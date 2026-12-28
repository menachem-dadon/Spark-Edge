// Wave UI-17: the code of the screens comes ahead, and a wait shows nothing at first and does not flash.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/navigation', () => ({ preloadCode: vi.fn(async () => undefined) }));

import { palettes, themes } from '$lib/design-system/tokens';
import { WAIT_HIDDEN_MS, WAIT_SHOWN_MS } from '$lib/design-system/waiting.svelte';
import { AHEAD_AFTER_MS, AHEAD_PAUSE_MS, loadAhead } from '$lib/features/shell/ahead';
import { waitProbe } from './wave-ui17-probe.svelte';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('the screens that come ahead', () => {
	const paths = ['/#/a', '/#/b', '/#/c'];
	const start = (busy: () => boolean, load = vi.fn(async (_path: string) => undefined as unknown)) => ({ load, stop: loadAhead(busy, { load, idle: (run) => run() }, paths) });

	it('waits for the first screen, and then brings one after the other', async () => {
		const { load } = start(() => false);
		await vi.advanceTimersByTimeAsync(AHEAD_AFTER_MS - 1);
		expect(load).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(load.mock.calls.map(([path]) => path)).toEqual(paths);
	});

	it('asks for the next one only when the last one is here', async () => {
		let come = () => undefined as void;
		const load = vi.fn((_path: string) => new Promise<unknown>((resolve) => (come = () => resolve(undefined))));
		loadAhead(() => false, { load, idle: (run) => run() }, paths);
		await vi.advanceTimersByTimeAsync(AHEAD_AFTER_MS);
		expect(load).toHaveBeenCalledTimes(1);
		come();
		await vi.advanceTimersByTimeAsync(0);
		expect(load).toHaveBeenCalledTimes(2);
	});

	it('stops while a model works, and goes on afterwards from the same place', async () => {
		let busy = true;
		const { load } = start(() => busy);
		await vi.advanceTimersByTimeAsync(AHEAD_AFTER_MS + 5 * AHEAD_PAUSE_MS);
		expect(load).not.toHaveBeenCalled();
		busy = false;
		await vi.advanceTimersByTimeAsync(AHEAD_PAUSE_MS);
		expect(load).toHaveBeenCalledTimes(paths.length);
	});

	it('goes on after a screen that did not come, and ends when the window closes', async () => {
		const failing = start(() => false, vi.fn(async () => Promise.reject(new Error('away'))));
		await vi.advanceTimersByTimeAsync(AHEAD_AFTER_MS);
		expect(failing.load).toHaveBeenCalledTimes(paths.length);
		const stopped = start(() => false);
		stopped.stop();
		await vi.advanceTimersByTimeAsync(AHEAD_AFTER_MS * 2);
		expect(stopped.load).not.toHaveBeenCalled();
	});
});

describe('a wait', () => {
	const after = (ms: number) => {
		vi.advanceTimersByTime(ms);
		flushSync();
	};

	it('shows nothing when it ends soon', () => {
		const probe = waitProbe(true);
		flushSync();
		expect(probe.stage).toBe('hidden');
		after(WAIT_HIDDEN_MS - 10);
		probe.waiting = false;
		flushSync();
		expect(probe.stage).toBe('done');
		after(1000);
		expect(probe.stage).toBe('done');
		probe.stop();
	});

	it('shows its shape when it goes on, and a shape that came stays for a moment', () => {
		const probe = waitProbe(true);
		flushSync();
		after(WAIT_HIDDEN_MS);
		expect(probe.stage).toBe('shape');
		after(20);
		probe.waiting = false;
		flushSync();
		expect(probe.stage).toBe('shape');
		after(WAIT_SHOWN_MS - 30);
		expect(probe.stage).toBe('shape');
		after(20);
		expect(probe.stage).toBe('done');
		probe.stop();
	});
});

describe('the window of Windows', () => {
	it('has the background of the page in both themes', () => {
		const header = readFileSync(join(__dirname, '..', '..', '..', 'sparkmoe', 'desktop-window.h'), 'utf8');
		for (const theme of themes) expect(header).toContain(`${theme}_background = 0x${palettes[theme].bg.slice(1).toUpperCase()}`);
	});
});
