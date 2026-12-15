import { describe, expect, it } from 'vitest';
import { EVENTS_URL, LiveState, UNAVAILABLE_AFTER_MS, type EventStreamLike, type Timers } from '$lib/state/live.svelte';

class FakeStream implements EventStreamLike {
	readyState = 0;
	onopen: ((event: Event) => void) | null = null;
	onerror: ((event: Event) => void) | null = null;
	closed = false;
	readonly listeners = new Map<string, (event: MessageEvent<string>) => void>();

	constructor(readonly url: string) {}

	addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
		this.listeners.set(type, listener);
	}

	close(): void {
		this.closed = true;
		this.readyState = 2;
	}

	open(): void {
		this.readyState = 1;
		this.onopen?.(new Event('open'));
	}

	emit(topic: string, data: unknown): void {
		this.listeners.get(topic)?.({ data: typeof data === 'string' ? data : JSON.stringify(data) } as MessageEvent<string>);
	}

	// The browser retries a broken stream by itself: the state goes back to connecting.
	drop(): void {
		this.readyState = 0;
		this.onerror?.(new Event('error'));
	}

	// An HTTP error (such as 503) closes the stream for good.
	refuse(): void {
		this.readyState = 2;
		this.onerror?.(new Event('error'));
	}
}

class FakeTimers implements Timers {
	now = 0;
	readonly pending = new Map<number, { at: number; run: () => void }>();
	#next = 1;

	setTimeout(run: () => void, ms: number): unknown {
		const id = this.#next++;
		this.pending.set(id, { at: this.now + ms, run });
		return id;
	}

	clearTimeout(handle: unknown): void {
		this.pending.delete(handle as number);
	}

	advance(ms: number): void {
		this.now += ms;
		for (const [id, timer] of [...this.pending].sort((a, b) => a[1].at - b[1].at)) {
			if (timer.at > this.now) continue;
			this.pending.delete(id);
			timer.run();
		}
	}
}

function setup() {
	const streams: FakeStream[] = [];
	const timers = new FakeTimers();
	const live = new LiveState((url) => {
		const stream = new FakeStream(url);
		streams.push(stream);
		return stream;
	}, timers);
	return { live, streams, timers, last: () => streams[streams.length - 1]! };
}

describe('live state', () => {
	it('opens the event stream of the manager', () => {
		const { live, streams } = setup();
		expect(live.connection).toBe('connecting');
		live.start();
		expect(streams).toHaveLength(1);
		expect(streams[0]!.url).toBe(EVENTS_URL);
		streams[0]!.open();
		expect(live.connection).toBe('open');
	});

	it('keeps the latest value of every topic', () => {
		const { live, last } = setup();
		live.start();
		last().open();
		expect(live.ready).toBe(false);
		last().emit('status', { phase: 'ready', server_ready: true });
		last().emit('models', { data: [{ id: 'a', status: { value: 'loaded' } }, { status: {} }] });
		last().emit('library', { models: [], revision: 1, catalog_revision: 1 });
		last().emit('metrics', { models: {}, memory: { total_bytes: 1, available_bytes: 1 } });
		last().emit('ui', { revision: 3, values: { theme: 'dark' } });
		last().emit('application', { revision: 3, locale: 'en' });
		last().emit('downloads', { jobs: [], directory: 'x' });
		expect(live.ready).toBe(true);
		expect(live.status?.phase).toBe('ready');
		// A row without an id is dropped.
		expect(live.models.map((model) => model.id)).toEqual(['a']);
		expect(live.ui?.values.theme).toBe('dark');
		expect(live.application?.locale).toBe('en');
		expect(live.downloads?.directory).toBe('x');
	});

	it('keeps a newer event when the answer to an older save arrives late', () => {
		const { live, last } = setup();
		live.start();
		last().open();
		last().emit('ui', { revision: 9, values: { level: 'developer' } });
		live.apply('ui', { revision: 3, values: { level: 'basic' } });
		expect(live.ui?.values.level).toBe('developer');
		live.apply('ui', { revision: 10, values: { level: 'advanced' } });
		expect(live.ui?.values.level).toBe('advanced');
		// A manager that started again may count from the start: its stream wins.
		last().emit('ui', { revision: 1, values: {} });
		expect(live.ui?.revision).toBe(1);
	});

	it('skips a broken event and keeps the last good value', () => {
		const { live, last } = setup();
		live.start();
		last().open();
		last().emit('status', { phase: 'ready' });
		last().emit('status', '{not json');
		expect(live.status?.phase).toBe('ready');
	});

	it('waits for the browser to reconnect a broken stream, then says the manager is unavailable', () => {
		const { live, streams, timers, last } = setup();
		live.start();
		last().open();
		last().drop();
		expect(live.connection).toBe('reconnecting');
		// The browser reconnects by itself, so no new stream is made.
		expect(streams).toHaveLength(1);
		timers.advance(UNAVAILABLE_AFTER_MS);
		expect(live.connection).toBe('unavailable');
		last().open();
		expect(live.connection).toBe('open');
	});

	it('connects again after a refused stream, waiting longer each time', () => {
		const { live, streams, timers, last } = setup();
		live.start();
		last().refuse();
		expect(last().closed).toBe(true);
		timers.advance(999);
		expect(streams).toHaveLength(1);
		timers.advance(1);
		expect(streams).toHaveLength(2);
		last().refuse();
		timers.advance(1999);
		expect(streams).toHaveLength(2);
		timers.advance(1);
		expect(streams).toHaveLength(3);
		last().open();
		expect(live.connection).toBe('open');
	});

	it('shows the unavailable state when the first connection never opens', () => {
		const { live, timers, last } = setup();
		live.start();
		last().refuse();
		timers.advance(UNAVAILABLE_AFTER_MS);
		expect(live.connection).toBe('unavailable');
	});

	it('connects at once when asked to try again', () => {
		const { live, streams, timers, last } = setup();
		live.start();
		last().refuse();
		timers.advance(UNAVAILABLE_AFTER_MS);
		const before = streams.length;
		live.reconnect();
		expect(streams).toHaveLength(before + 1);
		expect(last().closed).toBe(false);
		last().open();
		expect(live.connection).toBe('open');
	});

	it('ignores a stream it already replaced', () => {
		const { live, streams, last } = setup();
		live.start();
		const first = last();
		live.reconnect();
		first.emit('status', { phase: 'stopped' });
		first.open();
		expect(live.status).toBeNull();
		expect(live.connection).toBe('connecting');
		expect(streams).toHaveLength(2);
	});

	it('closes the stream and its timers when stopped', () => {
		const { live, timers, last } = setup();
		const stop = live.start();
		last().refuse();
		stop();
		expect(last().closed).toBe(true);
		expect(timers.pending.size).toBe(0);
	});
});
