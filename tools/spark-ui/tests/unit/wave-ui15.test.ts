import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, FADE_MS, freshLetters, Pace, WAIT_MS, wholeSigns, type Arrival } from '$lib/features/chat/pace.svelte';

// Hebrew and other signs are written as code points: source files are ASCII.
const FAMILY = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
const POINTED = '\u05E9\u05C1\u05B8';

describe('the speed of the letters (UI-15)', () => {
	// Runs the drawing at 60 frames a second over chunks that come at given times.
	function play(chunks: { at: number; count: number }[], until: number) {
		const arrivals: Arrival[] = [];
		const waiting = [...chunks];
		const seen: { at: number; shown: number; waited: number }[] = [];
		let shown = 0;
		let end = 0;
		for (let now = 0; now <= until; now += 1000 / 60) {
			while (waiting[0] && waiting[0].at <= now) {
				end += waiting[0].count;
				arrivals.push({ end, at: waiting.shift()!.at });
			}
			shown = advance(shown, arrivals, now, 1000 / 60);
			const oldest = arrivals.find((item) => item.end > shown + 1e-9);
			seen.push({ at: now, shown, waited: oldest ? now - oldest.at : 0 });
		}
		return seen;
	}

	it('shows letters that come in groups at an even speed', () => {
		const seen = play(Array.from({ length: 40 }, (_, index) => ({ at: index * 60, count: 12 })), 2300);
		const steps = seen.slice(1).map((item, index) => item.shown - seen[index]!.shown).slice(40);
		// 12 letters in 60 ms are 3.3 in a frame.
		expect(Math.min(...steps)).toBeGreaterThan(2);
		expect(Math.max(...steps)).toBeLessThan(4.7);
	});

	it('never holds a letter for more than a quarter of a second', () => {
		const chunks = [{ at: 0, count: 4 }, { at: 700, count: 90 }, { at: 720, count: 3 }, { at: 1500, count: 1 }, { at: 1510, count: 400 }];
		const seen = play(chunks, 2200);
		expect(Math.max(...seen.map((item) => item.waited))).toBeLessThanOrEqual(WAIT_MS);
		expect(seen.at(-1)!.shown).toBe(498);
	});

	it('never shows a letter that did not come, and never goes back', () => {
		const seen = play([{ at: 0, count: 10 }, { at: 100, count: 10 }], 600);
		for (const [index, item] of seen.entries()) {
			expect(item.shown).toBeLessThanOrEqual(item.at >= 100 ? 20 : 10);
			expect(item.shown).toBeGreaterThanOrEqual(seen[index - 1]?.shown ?? 0);
		}
	});
});

describe('signs of more than one character', () => {
	it.each([['an emoji family', FAMILY], ['a letter with its points', POINTED], ['a flag', '\u{1F1EE}\u{1F1F1}']])('%s shows whole or not at all', (_, sign) => {
		const text = `ab${sign}cd`;
		for (let to = 2; to <= text.length; to++) {
			const end = wholeSigns(text, 2, to);
			expect(end <= 2 || end >= 2 + sign.length, `${to}`).toBe(true);
			expect(end).toBeLessThanOrEqual(to);
		}
		expect(wholeSigns(text, 2, text.length)).toBe(text.length);
	});

	it('finds the end also when it is far from what shows', () => {
		const text = 'x'.repeat(100) + POINTED + 'y'.repeat(100);
		expect(wholeSigns(text, 0, 101)).toBe(100);
		expect(wholeSigns(text, 0, 103)).toBe(103);
		expect(wholeSigns(text, 0, 150)).toBe(150);
	});
});

describe('the last letters get their color', () => {
	it('from the newest, in steps, and then none is left', () => {
		const history = [{ at: 0, count: 5 }, { at: 100, count: 3 }, { at: 200, count: 2 }];
		expect(freshLetters(history, 200)).toEqual([2, 3, 5, 0]);
		expect(freshLetters(history, FADE_MS)).toEqual([0, 2, 3, 0]);
		expect(freshLetters(history, 200 + FADE_MS)).toEqual([0, 0, 0, 0]);
	});
});

describe('the text that shows', () => {
	let frames: Map<number, FrameRequestCallback>;
	let timers: Map<number, { at: number; call: () => void }>;
	let clock = 0;
	let next = 1;
	const run = (milliseconds: number) => {
		for (let left = milliseconds; left > 0; left -= 1000 / 60) {
			clock += 1000 / 60;
			for (const [id, { at, call }] of [...timers]) {
				if (at > clock) continue;
				timers.delete(id);
				call();
			}
			const due = [...frames.values()];
			frames.clear();
			for (const call of due) call(clock);
		}
	};
	beforeEach(() => {
		frames = new Map();
		timers = new Map();
		clock = 1000;
		vi.stubGlobal('requestAnimationFrame', (call: FrameRequestCallback) => (frames.set(next, call), next++));
		vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
		vi.stubGlobal('setTimeout', (call: () => void, wait = 0) => (timers.set(next, { at: clock + wait, call }), next++));
		vi.stubGlobal('clearTimeout', (id: number) => timers.delete(id));
		vi.spyOn(performance, 'now').mockImplementation(() => clock);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		document.documentElement.className = '';
	});

	it('follows the text and gets to its end', () => {
		const pace = new Pace('');
		pace.push('one two three', true);
		expect(pace.text).toBe('');
		run(100);
		expect(pace.text.length).toBeGreaterThan(0);
		expect(pace.text.length).toBeLessThan(13);
		run(200);
		expect(pace.text).toBe('one two three');
		run(FADE_MS + 50);
		expect(frames.size + timers.size).toBe(0);
	});

	it('shows all of it at once at the end, after a stop and with less motion', () => {
		const pace = new Pace('');
		pace.push('one two three', true);
		pace.push('one two three', false);
		expect(pace.text).toBe('one two three');
		pace.end();
		expect(frames.size + timers.size).toBe(0);
		document.documentElement.className = 'reduce-motion';
		const still = new Pace('');
		still.push('one', true);
		expect(still.text).toBe('one');
		expect(frames.size + timers.size).toBe(0);
	});

	it('starts again when the answer is written again, and a finished message is there from its first drawing', () => {
		const pace = new Pace('an old answer');
		expect(pace.text).toBe('an old answer');
		pace.push('', true);
		expect(pace.text).toBe('');
		pace.push('new', true);
		run(300);
		expect(pace.text).toBe('new');
		pace.end();
	});
});
