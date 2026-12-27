import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, FADE_MS, FADE_STEPS, freshLetters, Pace, QUIET_MS, WAIT_MS, wholeSigns, wholeWords, type Arrival } from '$lib/features/chat/pace.svelte';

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

describe('whole words', () => {
	const cut = (text: string, to = text.length, from = 0) => text.slice(0, wholeWords(text, from, to));
	it('a word shows when the space after it came', () => {
		expect(cut('one two')).toBe('one');
		expect(cut('one two ')).toBe('one two');
		expect(cut('one two ', 6)).toBe('one');
		expect(cut('one')).toBe('');
		expect(cut('one\n\ntwo')).toBe('one');
	});

	it('the sign that starts a line comes with the first word after it', () => {
		expect(cut('one\n- two')).toBe('one');
		expect(cut('one\n- two ')).toBe('one\n- two');
		expect(cut('one\n12. two')).toBe('one');
		expect(cut('one\n### two')).toBe('one');
		// A line of signs only is a line across the page.
		expect(cut('one\n\n---\n')).toBe('one\n\n---');
		expect(cut('2 - 1 ')).toBe('2 - 1');
	});

	it('a text without spaces does not wait', () => {
		const text = '\u6F22'.repeat(60);
		expect(cut(text, 40)).toBe('\u6F22'.repeat(40));
		expect(cut(text, 20)).toBe('');
	});
});

describe('the last words get their color', () => {
	it('from the newest, in steps, and then none is left', () => {
		const step = FADE_MS / FADE_STEPS;
		const words = [{ at: 0, from: 10 }, { at: step, from: 15 }, { at: 3 * step, from: 18 }];
		expect(freshLetters(words, 20, 3 * step)).toEqual([{ step: 0, count: 2 }, { step: 2, count: 3 }, { step: 3, count: 5 }]);
		expect(freshLetters(words, 20, FADE_MS)).toEqual([{ step: FADE_STEPS - 3, count: 2 }, { step: FADE_STEPS - 1, count: 3 }]);
		expect(freshLetters(words, 20, FADE_MS * 2)).toEqual([]);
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
		const seen = new Set<string>();
		for (let left = 0; left < 300; left += 20) {
			run(20);
			seen.add(pace.text);
		}
		expect([...seen]).toEqual(['one', 'one two']);
		// The last word may go on, until nothing comes for a while.
		run(QUIET_MS);
		expect(pace.text).toBe('one two three');
		run(FADE_MS + 50);
		expect(frames.size + timers.size).toBe(0);
	});

	it('shows only whole words when a slow model sends a part of a word at a time', () => {
		const pace = new Pace('');
		const text = 'reading slowly from the drive ';
		const seen = new Set<string>();
		for (let end = 3; end <= text.length; end += 3) {
			pace.push(text.slice(0, end), true);
			for (let left = 0; left < 320; left += 50) {
				run(50);
				seen.add(pace.text);
			}
		}
		run(300);
		seen.add(pace.text);
		expect([...seen]).toEqual(['', 'reading', 'reading slowly', 'reading slowly from', 'reading slowly from the', 'reading slowly from the drive', text]);
	});

	it('gives the page a text whose open signs are closed, and the message keeps its own', () => {
		const pace = new Pace('');
		pace.push('a **bold word** ', true);
		run(1000);
		pace.push('a **bold word** and **another one', true);
		run(300);
		expect(pace.text).toBe('a **bold word** and **another');
		expect(pace.view).toBe('a **bold word** and **another**');
		pace.push('a **bold word** and **another one', false);
		expect(pace.view).toBe('a **bold word** and **another one');
		pace.end();
	});

	it('a word never gets lighter again, also when the text around it is drawn in another way', () => {
		const root = document.body.appendChild(document.createElement('div'));
		const pace = new Pace('');
		const sets = new Map<string, Set<AbstractRange>>();
		vi.stubGlobal('CSS', { highlights: sets });
		vi.stubGlobal('Highlight', Set);
		vi.stubGlobal('StaticRange', class { constructor(value: object) { Object.assign(this, value); } });
		const light = () => [...sets].flatMap(([name, ranges]) => [...ranges].map((range) => [name.slice(10), range.startContainer.textContent!.slice(range.startOffset, range.endOffset)].join(' ')));
		pace.push('one **two** ', true);
		root.innerHTML = '<p>one</p>';
		pace.drawn(root);
		expect(light()).toEqual(['1 one']);
		clock += FADE_MS / 2;
		root.innerHTML = '<p>one <b>two</b></p>';
		pace.drawn(root);
		expect(light().sort()).toEqual(['1  ', '1 two', `${FADE_STEPS / 2 + 1} one`]);
		pace.end();
		root.remove();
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
		pace.push('new ', true);
		run(300);
		expect(pace.text).toBe('new');
		pace.end();
	});
});
