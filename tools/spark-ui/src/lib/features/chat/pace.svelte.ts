// The letters of an answer in an even stream. The model sends a few letters at a time, sometimes many at once, and what shows
// follows the speed they come in: each one waits a moment, so there is always something to show next. Only the drawing waits.
// The message itself has all of its text at once, for saving, copying, searching and counting.
import { onDestroy, untrack } from 'svelte';
import { reducedMotion } from '$lib/design-system/motion';

// The longest time a letter waits.
export const WAIT_MS = 250;
// 20 drawings in a second. Every drawing takes time from the model that writes on the same computer: with 30 of them it was 3%
// slower, and with 20 it is as fast as before there was an even stream. The page moves smoothly between them.
const DRAW_MS = 1000 / 20;
// The timer ends a little before the frame that draws.
const EARLY_MS = 6;
// A new letter gets its full color in this time, in steps: each step is a highlight with a color of its own (base.css).
export const FADE_MS = 280;
export const FADE_STEPS = 4;
const HIGHLIGHT = 'spark-new-';

export interface Arrival {
	// The length of the text when it came, and when.
	end: number;
	at: number;
}

// How many letters show after some time, so that no letter waits too long. Letters that come at a steady speed show at that speed.
export function advance(shown: number, arrivals: readonly Arrival[], now: number, elapsed: number): number {
	let speed = 0;
	for (const { end, at } of arrivals) {
		if (end <= shown) continue;
		const left = at + WAIT_MS - now;
		if (left <= 0) shown = end;
		else speed = Math.max(speed, (end - shown) / left);
	}
	return Math.min(arrivals.at(-1)?.end ?? shown, shown + speed * elapsed);
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
// No sign has more parts than this (a family emoji with skin colors).
const LONGEST_SIGN = 40;

// The last place that is not later than "to" and not inside a sign: a letter with its points, or an emoji of several parts.
export function wholeSigns(text: string, from: number, to: number): number {
	let place = from;
	const start = Math.max(from, to - LONGEST_SIGN);
	// Far from the end of what shows, the first signs of the piece may start in the middle of one: only its end is used.
	for (const { index, segment } of graphemes.segment(text.slice(start, to + LONGEST_SIGN))) {
		const end = start + index + segment.length;
		if (end > to) break;
		place = end;
	}
	return place;
}

// How many of the last letters are still in each step of their way to the full color, from the newest.
export function freshLetters(history: readonly { at: number; count: number }[], now: number): number[] {
	const result = Array.from({ length: FADE_STEPS }, () => 0);
	for (const { at, count } of history) {
		const step = Math.floor(((now - at) / FADE_MS) * FADE_STEPS);
		if (step < FADE_STEPS) result[Math.max(0, step)]! += count;
	}
	return result;
}

export class Pace {
	// What shows now.
	text = $state('');
	#full: string;
	#shown: number;
	#arrivals: Arrival[] = [];
	#history: { at: number; count: number }[] = [];
	#root: HTMLElement | null = null;
	#ranges: AbstractRange[][] = [];
	#frame = 0;
	#timer = 0;
	#last = 0;
	#live = false;

	constructor(text: string) {
		this.text = this.#full = text;
		this.#shown = text.length;
	}

	// The text of the message changed. live: it is written now, and the reader sees it.
	push(full: string, live: boolean): void {
		if (full === this.#full && (live || full === this.text)) {
			// The answer ended after all of it showed.
			if (!live) this.#live = false;
			return;
		}
		const goesOn = full.startsWith(this.text);
		const wasLive = this.#live;
		this.#full = full;
		this.#live = live;
		if (!live || !goesOn || document.hidden || reducedMotion()) return this.#finish(goesOn && wasLive && !document.hidden);
		this.#arrivals.push({ end: full.length, at: performance.now() });
		this.#start();
	}

	// All of it, now. The last letters still get their color slowly.
	#finish(fades: boolean): void {
		this.#arrivals = [];
		if (fades && !reducedMotion()) this.#show(this.#full.length, performance.now());
		else {
			this.#history = [];
			this.#shown = this.#full.length;
			this.text = this.#full;
			this.#clear();
		}
		if (this.#history.length) this.#start();
	}

	// True when there are new letters. The one who draws the text marks them (drawn).
	#show(length: number, now: number): boolean {
		const count = length - this.text.length;
		this.#shown = Math.max(this.#shown, length);
		if (count <= 0) return false;
		this.#history.push({ at: now, count });
		this.text = this.#full.slice(0, length);
		return true;
	}

	// Between two drawings there is no work at all: a frame that is asked for costs, also when nothing changes in it.
	#start(): void {
		if (this.#frame || this.#timer) return;
		this.#timer = window.setTimeout(() => {
			this.#timer = 0;
			this.#frame = requestAnimationFrame(this.#step);
		}, Math.max(0, this.#last + DRAW_MS - EARLY_MS - performance.now()));
	}

	readonly #step = (now: number): void => {
		this.#frame = 0;
		// After a rest the first frame is one drawing long.
		const elapsed = Math.min(now - this.#last, 2 * DRAW_MS);
		this.#last = now;
		let added = false;
		if (this.#arrivals.length) {
			this.#shown = advance(this.#shown, this.#arrivals, now, elapsed);
			this.#arrivals = this.#arrivals.filter(({ end }) => end > this.#shown);
			const length = Math.floor(this.#shown);
			added = this.#show(length >= this.#full.length ? length : wholeSigns(this.#full, this.text.length, length), now);
		}
		this.#history = this.#history.filter(({ at }) => now - at < FADE_MS);
		if (!added) this.#mark(now);
		if (this.#arrivals.length || this.#history.length) this.#start();
		else this.#clear();
	};

	// The text of the element is drawn again.
	drawn(root: HTMLElement): void {
		this.#root = root;
		if (this.#history.length) this.#mark(performance.now());
	}

	#mark(now: number): void {
		const root = this.#root;
		if (!root?.isConnected || typeof CSS === 'undefined' || !('highlights' in CSS)) return;
		this.#clear();
		const counts = freshLetters(this.#history, now);
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		let node = walker.lastChild() as Text | null;
		let end = node?.length ?? 0;
		for (let step = 0; step < counts.length; step++) {
			const ranges: AbstractRange[] = [];
			for (let left = counts[step]!; node && left > 0; ) {
				const start = Math.max(0, end - left);
				// Space between the blocks is not a letter of the answer.
				if (node.data.trim()) {
					if (end > start) ranges.push(new StaticRange({ startContainer: node, startOffset: start, endContainer: node, endOffset: end }));
					left -= end - start;
				}
				end = start;
				if (end === 0 || !node.data.trim()) {
					node = walker.previousNode() as Text | null;
					end = node?.length ?? 0;
				}
			}
			this.#ranges.push(ranges);
			const name = HIGHLIGHT + (step + 1);
			let highlight = CSS.highlights.get(name);
			if (!highlight) CSS.highlights.set(name, (highlight = new Highlight()));
			for (const range of ranges) highlight.add(range);
		}
	}

	// Two answers of a comparison are written together, so each one takes out only its own letters.
	#clear(): void {
		this.#ranges.forEach((ranges, step) => {
			const highlight = CSS.highlights.get(HIGHLIGHT + (step + 1));
			for (const range of ranges) highlight?.delete(range);
		});
		this.#ranges = [];
	}

	stop(): void {
		cancelAnimationFrame(this.#frame);
		clearTimeout(this.#timer);
		this.#frame = this.#timer = 0;
	}

	end(): void {
		this.stop();
		if (this.#ranges.length) this.#clear();
	}
}

// The text of a message as it shows, for the component that draws it. Call it while the component is created.
export function paced(text: () => string, live: () => boolean): Pace {
	const pace = new Pace(untrack(text));
	$effect.pre(() => {
		const full = text();
		const now = live();
		untrack(() => pace.push(full, now));
	});
	$effect(() => {
		if (!live()) return;
		// The frames stop in a hidden window, so what waits shows at once.
		const hide = () => document.hidden && pace.push(untrack(text), false);
		document.addEventListener('visibilitychange', hide);
		return () => document.removeEventListener('visibilitychange', hide);
	});
	onDestroy(() => pace.end());
	return pace;
}
