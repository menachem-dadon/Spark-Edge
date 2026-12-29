// The words of an answer in an even stream. The model sends a few letters at a time, sometimes many at once and sometimes one piece
// in a third of a second, and what shows follows the speed they come in, one whole word after the other: a word that grows would
// jump to the next line in its middle, and in Hebrew also change its place. Only the drawing waits. The message itself has all of
// its text at once, for saving, copying, searching and counting.
import { onDestroy, untrack } from 'svelte';
import { reducedMotion } from '$lib/design-system/motion';
import { useUiScope } from '$lib/state/ui-scope';
import { closeSigns } from './open-signs';

// The longest time a whole word waits.
export const WAIT_MS = 250;
// A word whose end does not come shows as it is after this time without a new letter.
export const QUIET_MS = 600;
// 20 drawings in a second. Every drawing takes time from the model that writes on the same computer: with 30 of them it was 3%
// slower, and with 20 it is as fast as before there was an even stream. The page moves smoothly between them.
const DRAW_MS = 1000 / 20;
// The timer ends a little before the frame that draws.
const EARLY_MS = 6;
// A new word gets its full color in this time, in one step for each drawing, so no step can be told from the next one. Each step is
// a highlight with a color of its own (base.css).
export const FADE_STEPS = 8;
export const FADE_MS = FADE_STEPS * DRAW_MS;
const HIGHLIGHT = 'spark-new-';

export interface Arrival {
	// The length of the text when it came, and when.
	end: number;
	at: number;
}

// How many letters may show after some time, so that no letter waits too long. Letters that come at a steady speed show at that
// speed.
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

const SPACE = /\s/;
// A text without spaces, such as Japanese or a long address, does not wait for the end of its word.
const LONGEST_WORD = 32;
// The sign that starts a line says what the line is, and shows with its first word: a hyphen alone would turn the line above it
// into a heading for a moment.
const LINE_SIGN = /^[ \t]*(?:[-+*>#=_|~]+|\d{1,9}[.)])$/;

// The end of the last whole word that is not later than "to". The word is whole when a space comes after it.
export function wholeWords(text: string, from: number, to: number): number {
	for (let place = Math.min(to, text.length - 1); place > from; place--) {
		if (!SPACE.test(text[place]!) || SPACE.test(text[place - 1]!)) {
			if (to - place >= LONGEST_WORD) return wholeSigns(text, from, to);
			continue;
		}
		if (text[place] !== '\n' && LINE_SIGN.test(text.slice(text.lastIndexOf('\n', place - 1) + 1, place))) continue;
		return place;
	}
	return from;
}

export interface Word {
	// Where its letters start in the text on the page, and when it showed.
	from: number;
	at: number;
}

// How many of the last letters are in each step of their way to the full color: the newest first, up to the first word that has it.
export function freshLetters(words: readonly Word[], length: number, now: number): { step: number; count: number }[] {
	const result: { step: number; count: number }[] = [];
	let end = length;
	for (const { from, at } of words.toReversed()) {
		const step = Math.max(0, Math.floor(((now - at) / FADE_MS) * FADE_STEPS));
		if (step >= FADE_STEPS) break;
		if (end > from) result.push({ step, count: end - from });
		end = Math.min(end, from);
	}
	return result;
}

export class Pace {
	// What shows now: a part of the message from its start, and the same for the page, with the open signs of Markdown closed.
	text = $state('');
	view = $state('');
	#full: string;
	#shown: number;
	#arrivals: Arrival[] = [];
	#came = 0;
	#words: Word[] = [];
	// The length of the text on the page when it was drawn last. Text that was here before the first drawing is not new.
	#drawn: number | undefined;
	#root: HTMLElement | null = null;
	#ranges: { step: number; range: AbstractRange }[] = [];
	#frame = 0;
	#timer = 0;
	#last = 0;
	#live = false;
	#fades = false;

	constructor(text: string) {
		this.text = this.view = this.#full = text;
		this.#shown = text.length;
		if (!text) this.#drawn = 0;
	}

	// The text of the message changed. live: it is written now, and the reader sees it. whole: what waits shows at once.
	push(full: string, live: boolean, whole = false): void {
		if (full === this.#full && ((live && !whole) || full === this.text)) {
			// The answer ended after all of it showed.
			if (!live) {
				this.#live = false;
				this.view = this.text;
			}
			return;
		}
		const goesOn = full.startsWith(this.text);
		const wasLive = this.#live;
		this.#full = full;
		this.#live = live;
		if (!live || whole || !goesOn || document.hidden || reducedMotion()) return this.#finish(goesOn && wasLive && !whole && !document.hidden && !reducedMotion());
		this.#fades = true;
		this.#came = performance.now();
		this.#arrivals.push({ end: full.length, at: this.#came });
		this.#start();
	}

	// All of it, now. The last words still get their color slowly.
	#finish(fades: boolean): void {
		this.#arrivals = [];
		this.#fades = fades;
		this.#shown = this.#full.length;
		this.#put(this.#full);
		if (fades) return void (this.#words.length && this.#start());
		this.#words = [];
		this.#clear();
	}

	#put(text: string): void {
		this.text = text;
		this.view = this.#live ? closeSigns(text) : text;
	}

	// Between two drawings there is no work at all: a frame that is asked for costs, also when nothing changes in it.
	#start(at = this.#last + DRAW_MS): void {
		if (this.#frame) return;
		clearTimeout(this.#timer);
		this.#timer = window.setTimeout(() => {
			this.#timer = 0;
			this.#frame = requestAnimationFrame(this.#step);
		}, Math.max(0, at - EARLY_MS - performance.now()));
	}

	readonly #step = (now: number): void => {
		this.#frame = 0;
		// After a rest the first frame is one drawing long.
		const elapsed = Math.min(now - this.#last, 2 * DRAW_MS);
		this.#last = now;
		if (this.#arrivals.length) {
			this.#shown = advance(this.#shown, this.#arrivals, now, elapsed);
			this.#arrivals = this.#arrivals.filter(({ end }) => end > this.#shown);
		}
		const before = this.text.length;
		const quiet = now - this.#came >= QUIET_MS;
		const to = Math.floor(this.#shown);
		const length = quiet && to >= this.#full.length ? to : wholeWords(this.#full, before, to);
		if (length > before) this.#put(this.#full.slice(0, length));
		this.#words = this.#words.filter(({ at }) => now - at < FADE_MS);
		// New words are marked by the one who draws the text (drawn).
		if (length === before) this.#mark(now);
		if (this.#arrivals.length || this.#words.length) this.#start();
		else if (this.text.length < this.#full.length) this.#start(this.#came + QUIET_MS);
	};

	// The text of the element is drawn again.
	drawn(root: HTMLElement): void {
		const length = root.textContent.length;
		const was = root === this.#root || !this.#root ? this.#drawn : undefined;
		this.#root = root;
		this.#drawn = length;
		if (was === undefined || !this.#fades) return;
		const now = performance.now();
		this.#words = this.#words.filter(({ from }) => from < length);
		if (length > was) this.#words.push({ from: was, at: now });
		this.#mark(now);
		if (this.#words.length) this.#start();
	}

	#mark(now: number): void {
		const root = this.#root;
		if (!root?.isConnected || typeof CSS === 'undefined' || !('highlights' in CSS)) return;
		this.#clear();
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		let node = walker.lastChild() as Text | null;
		let end = node?.length ?? 0;
		for (const { step, count } of freshLetters(this.#words, this.#drawn ?? 0, now)) {
			for (let left = count; node && left > 0; ) {
				const start = Math.max(0, end - left);
				// Space between the blocks is not a letter of the answer.
				if (end > start && node.data.trim()) this.#light(step, new StaticRange({ startContainer: node, startOffset: start, endContainer: node, endOffset: end }));
				left -= end - start;
				end = start;
				if (end === 0) {
					node = walker.previousNode() as Text | null;
					end = node?.length ?? 0;
				}
			}
		}
	}

	#light(step: number, range: AbstractRange): void {
		const name = HIGHLIGHT + (step + 1);
		let highlight = CSS.highlights.get(name);
		if (!highlight) CSS.highlights.set(name, (highlight = new Highlight()));
		highlight.add(range);
		this.#ranges.push({ step, range });
	}

	// Two answers of a comparison are written together, so each one takes out only its own letters.
	#clear(): void {
		for (const { step, range } of this.#ranges) CSS.highlights.get(HIGHLIGHT + (step + 1))?.delete(range);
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
	const scope = useUiScope();
	let was = false;
	$effect.pre(() => {
		const full = text();
		const now = live();
		const away = Boolean(scope.away);
		// Behind another screen nothing is seen, and what was written there is not new to a reader who comes back.
		untrack(() => pace.push(full, now, away || was));
		was = away;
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
