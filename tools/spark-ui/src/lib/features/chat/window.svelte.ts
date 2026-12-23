// Which messages of a long conversation are drawn (virtualization). A short conversation draws every message, so the
// search of the page (Ctrl+F) and screen readers find all of them. A long one draws the messages near the visible part,
// and keeps the space of the others with their measured height, or a guess until they were drawn once.
import type { Turn } from './turns';

// Up to this many turns (a question or an answer) every message is drawn.
export const DRAW_ALL = 60;
// The gap between two messages in .msgs-inner.
const GAP = 24;
// How far above and below the visible part messages are drawn, in heights of the visible part.
const OVERSCAN = 1.5;
const FIRST_GUESS: Record<Turn['kind'], number> = { user: 90, answer: 260 };

type Kind = Turn['kind'];

export interface Spacers {
	before: number;
	after: number;
}

export class MessageWindow {
	start = $state(0);
	end = $state(0);
	// Changes with each new height, so the space of the hidden messages follows.
	version = $state(0);
	#heights = new Map<string, { height: number; kind: Kind }>();
	#sum: Record<Kind, number> = { user: 0, answer: 0 };
	#count: Record<Kind, number> = { user: 0, answer: 0 };
	#width = 0;

	reset(): void {
		this.#heights.clear();
		this.#sum = { user: 0, answer: 0 };
		this.#count = { user: 0, answer: 0 };
		this.#set(0, 0);
		this.version += 1;
	}

	// The average of the drawn messages of the same kind is the best guess for one that was not drawn yet.
	#guess(kind: Kind): number {
		return this.#count[kind] > 0 ? this.#sum[kind] / this.#count[kind] : FIRST_GUESS[kind];
	}

	#height(key: string, kind: Kind): number {
		return this.#heights.get(key)?.height ?? this.#guess(kind);
	}

	#set(start: number, end: number): void {
		if (start !== this.start) this.start = start;
		if (end !== this.end) this.end = end;
	}

	spacers(keys: readonly string[], kinds: readonly Kind[]): Spacers {
		const n = keys.length;
		if (n <= DRAW_ALL) return { before: 0, after: 0 };
		let before = 0;
		for (let i = 0; i < this.start; i++) before += this.#height(keys[i] ?? '', kinds[i] ?? 'answer') + GAP;
		let after = 0;
		for (let i = this.end; i < n; i++) after += this.#height(keys[i] ?? '', kinds[i] ?? 'answer') + GAP;
		// The flex gap between the spacer and the next message is already there.
		return { before: Math.max(0, before - GAP), after: Math.max(0, after - GAP) };
	}

	// Draws the last messages, enough to fill the visible part and the margin above it.
	showEnd(count: number, visible: number, keys: readonly string[], kinds: readonly Kind[]): void {
		if (count <= DRAW_ALL) return this.#set(0, count);
		let start = count;
		let filled = 0;
		while (start > 0 && filled < visible * (1 + OVERSCAN)) {
			start -= 1;
			filled += this.#height(keys[start] ?? '', kinds[start] ?? 'answer') + GAP;
		}
		this.#set(start, count);
	}

	// Draws one message with the ones around it, wherever the list is scrolled now.
	showAt(index: number, visible: number, keys: readonly string[], kinds: readonly Kind[]): void {
		const n = keys.length;
		if (n <= DRAW_ALL) return this.#set(0, n);
		const height = (at: number) => this.#height(keys[at] ?? '', kinds[at] ?? 'answer') + GAP;
		let start = index;
		for (let above = 0; start > 0 && above < visible * OVERSCAN; above += height(start)) start -= 1;
		let end = index;
		for (let below = 0; end < n && below < visible * (1 + OVERSCAN); end++) below += height(end);
		this.#set(start, Math.max(end, index + 1));
	}

	// The number of turns changed and the reader is not at the end: the window stays where it was.
	clamp(count: number): void {
		if (count <= DRAW_ALL) return this.#set(0, count);
		const start = Math.min(this.start, count - 1);
		this.#set(start, Math.min(Math.max(this.end, start + 1), count));
	}

	// New heights from the drawn messages. Returns true when one changed.
	measured(entries: readonly ResizeObserverEntry[]): boolean {
		let changed = false;
		for (const entry of entries) {
			const element = entry.target as HTMLElement;
			const key = element.dataset.message;
			const height = entry.borderBoxSize[0]?.blockSize ?? element.offsetHeight;
			// A message whose text is not drawn yet is not its true height: the guess stays until it is.
			if (!key || height <= 0 || element.querySelector('.md:not([data-ready])')) continue;
			const kind: Kind = element.classList.contains('msg-user') ? 'user' : 'answer';
			const old = this.#heights.get(key);
			if (old && Math.abs(old.height - height) < 0.5) continue;
			if (old) {
				this.#sum[old.kind] -= old.height;
				this.#count[old.kind] -= 1;
			}
			this.#heights.set(key, { height, kind });
			this.#sum[kind] += height;
			this.#count[kind] += 1;
			changed = true;
		}
		if (changed) this.version += 1;
		return changed;
	}

	// The list has a new width, so every height may be different: they are measured again.
	resized(width: number): boolean {
		if (Math.abs(width - this.#width) < 1) return false;
		const first = this.#width === 0;
		this.#width = width;
		if (first) return false;
		this.#heights.clear();
		this.#sum = { user: 0, answer: 0 };
		this.#count = { user: 0, answer: 0 };
		this.version += 1;
		return true;
	}

	// Chooses the messages to draw from the scroll position. Every place comes from the same heights as the spacers, so
	// the list is where this count says it is: from the top of the spacer before the messages, or of the first message.
	update(box: HTMLElement, keys: readonly string[], kinds: readonly Kind[]): void {
		const n = keys.length;
		if (n <= DRAW_ALL) return this.#set(0, n);
		const visible = box.clientHeight || 800;
		const first = box.querySelector<HTMLElement>('.msgs-inner > .spacer, .msgs-inner > [data-message]');
		if (!first) return this.showEnd(n, visible, keys, kinds);
		const height = (at: number) => this.#height(keys[at] ?? '', kinds[at] ?? 'answer');
		const low = box.scrollTop - visible * OVERSCAN;
		const high = box.scrollTop + visible * (1 + OVERSCAN);
		let y = first.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
		let start = 0;
		while (start < n - 1 && y + height(start) < low) {
			y += height(start) + GAP;
			start += 1;
		}
		let end = start;
		while (end < n && y < high) {
			y += height(end) + GAP;
			end += 1;
		}
		this.#set(start, Math.max(end, start + 1));
	}
}
