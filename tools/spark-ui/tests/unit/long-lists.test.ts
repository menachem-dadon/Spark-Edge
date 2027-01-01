import { render } from '@testing-library/svelte';
import { createRawSnippet, flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from '$lib/design-system/components/Page.svelte';
import { BODY_LATEST_MS, frameFirst } from '$lib/design-system/frame-first.svelte';
import type { ListRow } from '$lib/design-system/rows.svelte';
import { scrollWay } from '$lib/design-system/scroll-way';
import { Pace } from '$lib/features/chat/pace.svelte';
import KeepProbe from './KeepProbe.svelte';
import { rowsProbe, type ProbeOptions } from './rows-probe.svelte';

const rowsOf = (count: number, kind = 'row'): ListRow[] => Array.from({ length: count }, (_, index) => ({ key: `r${index}`, kind }));
const px = (space: string | undefined) => (space ? parseFloat(space) : 0);

// An area of 300 pixels that scrolls a list, with a size that jsdom does not have.
function area(tall = 300) {
	const view = document.createElement('div');
	const list = document.createElement('div');
	view.style.overflowY = 'auto';
	view.append(list);
	document.body.append(view);
	const state = { visible: true, width: 600 };
	Object.defineProperty(view, 'clientHeight', { get: () => tall });
	view.getBoundingClientRect = () => ({ top: 0, bottom: tall, height: tall }) as DOMRect;
	list.getBoundingClientRect = () => ({ top: -view.scrollTop, bottom: 0, height: 0 }) as DOMRect;
	list.checkVisibility = () => state.visible;
	return { view, list, state };
}

describe('a list that draws only the rows in sight', () => {
	let idle: IdleRequestCallback[] = [];
	const free = () => {
		for (let round = 0; idle.length && round < 20; round++) {
			const now = idle;
			idle = [];
			for (const run of now) run({ didTimeout: false, timeRemaining: () => 40 });
			flushSync();
		}
	};
	beforeEach(() => {
		idle = [];
		document.body.replaceChildren();
		vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
		vi.stubGlobal('requestIdleCallback', (run: IdleRequestCallback) => idle.push(run));
		vi.stubGlobal('cancelIdleCallback', () => (idle = []));
	});
	afterEach(() => vi.unstubAllGlobals());

	let names = 0;
	function make(rows: readonly ListRow[], options: Partial<ProbeOptions> = {}) {
		const place = area();
		const probe = rowsProbe({ name: `test ${++names}`, rows, list: place.list, ...options });
		const scroll = (to: number) => {
			place.view.scrollTop = to;
			place.view.dispatchEvent(new Event('scroll'));
			flushSync();
		};
		const keys = () => probe.part.drawn.map(({ key }) => key);
		// The spaces and the drawn rows together are as tall as the whole list.
		const height = () => probe.part.drawn.reduce((sum, { key }) => sum + px(probe.part.space(key)) + 30, 0);
		return { ...place, probe, scroll, keys, height };
	}

	it('draws the part in sight first, then a screen on both sides, and always the first and the last row', () => {
		const { probe, scroll, keys, height } = make(rowsOf(2000));
		expect(probe.part.drawn.length).toBeLessThan(14);
		expect(keys()).toEqual(expect.arrayContaining(['r0', 'r9', 'r1999']));
		expect(height()).toBeCloseTo(60_000, 0);
		free();
		expect(keys()).toContain('r19');
		scroll(30_000);
		expect(keys()).toEqual(expect.arrayContaining(['r0', 'r1000', 'r1009', 'r1999']));
		expect(probe.part.drawn.length).toBeLessThan(16);
		expect(height()).toBeCloseTo(60_000, 0);
		free();
		expect(keys()).toEqual(expect.arrayContaining(['r991', 'r1019']));
		expect(probe.part.drawn.length).toBeLessThan(36);
		probe.stop();
	});

	it('keeps the row that was used last with its neighbours, and the rows the screen asks for', () => {
		const kept: string[] = ['r700'];
		const { list, probe, scroll, keys } = make(rowsOf(2000), { keep: () => kept });
		const row = document.createElement('button');
		row.dataset.row = 'r5';
		list.append(row);
		row.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
		scroll(45_000);
		expect(keys()).toEqual(expect.arrayContaining(['r4', 'r5', 'r6', 'r700', 'r1500']));
		expect(keys()).not.toContain('r8');
		probe.stop();
	});

	it('knows the place of a row that is not drawn', () => {
		const { probe } = make(rowsOf(2000));
		expect(probe.part.placeOf('r1500')).toBe(45_000);
		expect(probe.part.placeOf('nobody')).toBeUndefined();
		probe.stop();
	});

	it('holds the rows in sight for a moment while their order changes', () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
		const { list, probe, keys } = make(rowsOf(2000));
		const row = document.createElement('div');
		row.dataset.row = 'r3';
		row.getBoundingClientRect = () => ({ top: 90, bottom: 120 }) as DOMRect;
		list.append(row);
		probe.part.hold(500);
		probe.rows = [...rowsOf(2000).filter(({ key }) => key !== 'r3'), { key: 'r3', kind: 'row' }, { key: 'end', kind: 'row' }];
		expect(keys()).toContain('r3');
		vi.advanceTimersByTime(600);
		flushSync();
		expect(keys()).not.toContain('r3');
		probe.stop();
		vi.useRealTimers();
	});

	it('puts the cards of a grid side by side, and a title over all of them', () => {
		const rows = [{ key: 't', kind: 'title' }, ...rowsOf(10, 'card'), { key: 'u', kind: 'title' }, { key: 'last', kind: 'card' }];
		const { probe } = make(rows, { columns: () => 3, gap: 10 });
		// 1 title, 4 lines of cards, 1 title.
		expect(['t', 'r0', 'r2', 'r3', 'r9', 'u', 'last'].map((key) => probe.part.placeOf(key))).toEqual([0, 40, 40, 80, 160, 200, 240]);
		probe.stop();
	});

	it('tells the first card after the ones that are not drawn to start a line of its own', () => {
		const rows = [{ key: 't', kind: 'title' }, ...rowsOf(300, 'card')];
		const { probe, scroll, keys } = make(rows, { columns: () => 3, gap: 0 });
		free();
		scroll(1500);
		const part = keys();
		const jumps = part.filter((key, at) => at > 0 && rows.findIndex((row) => row.key === key) !== rows.findIndex((row) => row.key === part[at - 1]) + 1);
		expect(jumps.length).toBeGreaterThan(0);
		expect(part.filter((key) => probe.part.startsLine(key))).toEqual(jumps);
		// The whole line of cards stands under the space, and only its first one starts it.
		const at = part.indexOf(jumps[0]!);
		expect(new Set(part.slice(at, at + 3).map((key) => probe.part.space(key))).size).toBe(1);
		probe.stop();
	});

	it('keeps every row of a list that is not very long, and draws the rest of it when the list stands still', () => {
		vi.useFakeTimers({ toFake: ['performance'] });
		const { probe, scroll, keys } = make(rowsOf(200), { whole: 300 });
		expect(keys().length).toBeLessThan(14);
		free();
		const first = keys();
		scroll(3000);
		expect(keys()).toEqual(expect.arrayContaining([...first, 'r100']));
		scroll(0);
		expect(keys()).toContain('r100');
		// Not while it still moves.
		const moving = keys().length;
		free();
		expect(keys()).toHaveLength(moving);
		vi.advanceTimersByTime(400);
		for (let round = 0; round < 10; round++) free();
		expect(keys()).toHaveLength(200);
		probe.rows = rowsOf(400);
		free();
		expect(keys().length).toBeLessThan(60);
		probe.stop();
		vi.useRealTimers();
	});

	it('does nothing behind another screen', () => {
		const { state, probe, scroll, keys } = make(rowsOf(2000));
		const before = keys();
		state.visible = false;
		scroll(30_000);
		expect(keys()).toEqual(before);
		state.visible = true;
		scroll(30_000);
		expect(keys()).toContain('r1000');
		probe.stop();
	});

	it('takes a short list and an empty one', () => {
		const { probe, keys } = make(rowsOf(3));
		expect(keys()).toEqual(['r0', 'r1', 'r2']);
		probe.rows = [];
		expect(keys()).toEqual([]);
		probe.stop();
	});
});

describe('the way of a screen to a place', () => {
	let frames: FrameRequestCallback[] = [];
	let now = 0;
	const run = (count: number, ms = 1000 / 60) => {
		for (let step = 0; step < count && frames.length; step++) {
			now += ms;
			const next = frames;
			frames = [];
			for (const frame of next) frame(now);
		}
	};
	beforeEach(() => {
		frames = [];
		now = 0;
		document.documentElement.className = '';
		vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => frames.push(frame));
		vi.stubGlobal('cancelAnimationFrame', () => (frames = []));
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		document.documentElement.className = '';
	});

	function view(from: number, tall = 5000) {
		const node = document.createElement('div');
		Object.defineProperty(node, 'scrollHeight', { get: () => tall });
		Object.defineProperty(node, 'clientHeight', { get: () => 500 });
		node.scrollTop = from;
		return node;
	}

	it('goes there with a spring and tells how much is left', () => {
		const node = view(3000);
		const left: number[] = [];
		scrollWay(node, () => 200, (part) => left.push(part));
		run(10);
		expect(node.scrollTop).toBeLessThan(3000);
		expect(node.scrollTop).toBeGreaterThan(200);
		expect(node.style.overflowAnchor).toBe('none');
		run(300);
		expect(node.scrollTop).toBe(200);
		expect(node.style.overflowAnchor).toBe('');
		expect(left[0]).toBeGreaterThan(0.9);
		expect(left.at(-1)).toBe(0);
	});

	it('shows several pictures of the way also when each of them is slow', () => {
		const node = view(1500);
		const places: number[] = [];
		scrollWay(node, () => 0, () => places.push(node.scrollTop));
		run(12, 200);
		expect(places.filter((place) => place > 200 && place < 1300).length).toBeGreaterThan(3);
		run(300);
		expect(node.scrollTop).toBe(0);
	});

	it('follows a place that moves, and stays inside the area', () => {
		const node = view(1000);
		let place = 300;
		scrollWay(node, () => place);
		run(5);
		place = 9000;
		run(400);
		expect(node.scrollTop).toBe(4500);
	});

	it('stays with a place that moves when the rows there get their heights, until the hand of the user', () => {
		document.documentElement.className = 'reduce-motion';
		const node = view(0);
		let place = 700;
		const left: number[] = [];
		scrollWay(node, () => place, (part) => left.push(part));
		run(3);
		place = 950;
		run(2);
		expect(node.scrollTop).toBe(950);
		// Whatever goes with the area is there already, and does not leave again.
		expect(left.map(Math.abs)).toEqual([0]);
		window.dispatchEvent(new Event('wheel'));
		place = 100;
		run(100);
		expect(node.scrollTop).toBe(950);
	});

	it.each(['wheel', 'touchstart', 'pointerdown', 'keydown'])('stops at once with a %s of the user', (kind) => {
		const node = view(3000);
		const left: number[] = [];
		scrollWay(node, () => 0, (part) => left.push(part));
		run(8);
		const at = node.scrollTop;
		window.dispatchEvent(new Event(kind));
		run(100);
		expect(node.scrollTop).toBe(at);
		expect(left.at(-1)).toBe(0);
	});

	it('stops when something else scrolls the area', () => {
		const node = view(3000);
		scrollWay(node, () => 0);
		run(8);
		node.dispatchEvent(new Event('scroll'));
		expect(frames.length).toBe(1);
		node.scrollTop = 2500;
		node.dispatchEvent(new Event('scroll'));
		run(100);
		expect(node.scrollTop).toBe(2500);
	});

	it('is there at once with less motion', () => {
		document.documentElement.className = 'reduce-motion';
		const node = view(3000);
		scrollWay(node, () => 700);
		expect(node.scrollTop).toBe(700);
		run(100);
		expect(frames.length).toBe(0);
		expect(node.style.overflowAnchor).toBe('');
	});
});

describe('a screen that stays behind another one', () => {
	it('sleeps after a moment, keeps its nodes, and draws once what changed when it is back', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
		const log: string[] = [];
		const add = (text: string) => log.push(text);
		const { container, rerender, unmount } = render(KeepProbe, { shown: true, count: 1, log: add });
		const text = container.querySelector('p')!;
		expect(log).toEqual(['made', 'count 1', 'here']);
		await rerender({ shown: false });
		expect(container.querySelector('.keep')!.classList.contains('away')).toBe(true);
		expect(log.at(-1)).toBe('away');
		vi.advanceTimersByTime(400);
		flushSync();
		log.length = 0;
		for (const count of [2, 3, 4]) await rerender({ count });
		expect(log).toEqual([]);
		expect(text.textContent).toBe('1');
		await rerender({ shown: true });
		expect(container.querySelector('p')).toBe(text);
		expect(text.textContent).toBe('4');
		expect(log).toContain('count 4');
		expect(log).toContain('here');
		expect(log).not.toContain('made');
		expect(container.querySelector('.keep')!.classList.contains('away')).toBe(false);
		vi.advanceTimersByTime(400);
		flushSync();
		await rerender({ count: 5 });
		expect(text.textContent).toBe('5');
		unmount();
		expect(log.at(-1)).toBe('gone');
		vi.useRealTimers();
	});

	it('waits for a menu that is still closing', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
		const menu = document.createElement('div');
		const portal = document.createElement('div');
		portal.append(menu);
		const log: string[] = [];
		const { rerender } = render(KeepProbe, { props: { shown: true, count: 1, log: (text: string) => log.push(text), portal } });
		await rerender({ shown: false });
		menu.dataset.state = 'closed';
		vi.advanceTimersByTime(400);
		flushSync();
		await rerender({ count: 2 });
		expect(log).toContain('count 2');
		vi.advanceTimersByTime(400);
		menu.remove();
		vi.advanceTimersByTime(100);
		flushSync();
		await rerender({ count: 3 });
		expect(log).not.toContain('count 3');
		vi.useRealTimers();
	});
});

describe('the words of an answer behind another screen', () => {
	it('show at once, and also with the first change after the way back', () => {
		vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
		const pace = new Pace('');
		pace.push('One two three four', true);
		expect(pace.text).toBe('');
		pace.push('One two three four five', true, true);
		expect(pace.text).toBe('One two three four five');
		pace.push('One two three four five six', true);
		expect(pace.text).toBe('One two three four five');
		pace.push('One two three four five six', true, true);
		expect(pace.text).toBe('One two three four five six');
		pace.end();
		vi.restoreAllMocks();
	});
});

describe('a screen that shows its frame first', () => {
	const snippet = (name: string) => createRawSnippet(() => ({ render: () => `<p data-part="${name}"></p>` }));
	const parts = () => [...document.querySelectorAll<HTMLElement>('[data-part]')].map((part) => part.dataset.part);
	const screen = () => render(Page, { head: snippet('head'), children: snippet('body') });
	let pictures: FrameRequestCallback[] = [];
	beforeEach(() => {
		vi.useFakeTimers();
		pictures = [];
		vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => pictures.push(run));
		vi.stubGlobal('cancelAnimationFrame', () => void (pictures = []));
	});
	afterEach(() => {
		frameFirst(false);
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('shows all of itself at once when it builds fast', () => {
		screen();
		expect(parts()).toEqual(['head', 'body']);
	});

	it('shows the body after the picture with the frame when it builds slowly', async () => {
		frameFirst(true);
		screen();
		expect(parts()).toEqual(['head']);
		for (const run of pictures) run(0);
		flushSync();
		expect(parts()).toEqual(['head']);
		await vi.advanceTimersByTimeAsync(0);
		flushSync();
		expect(parts()).toEqual(['head', 'body']);
	});

	it('shows the body also in a window that shows no pictures', async () => {
		frameFirst(true);
		screen();
		await vi.advanceTimersByTimeAsync(BODY_LATEST_MS);
		flushSync();
		expect(parts()).toEqual(['head', 'body']);
	});
});
