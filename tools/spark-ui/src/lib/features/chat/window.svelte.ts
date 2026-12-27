// Which messages of a conversation are drawn (virtualization). An open conversation first draws only the messages in the visible
// part, so its first picture is whole and fast. The rest follow while the window is idle: in a short one until every message is
// drawn, so the search of the page (Ctrl+F) and screen readers find all of them, and in a long one until the messages near the
// visible part are. The others keep their space with their measured height, or a guess until they were drawn once.
import type { Turn } from './turns';

// Up to this many turns (a question or an answer) every message is drawn.
export const DRAW_ALL = 60;
// The gap between two messages in .msgs-inner.
const GAP = 24;
// How far above and below the visible part messages are drawn, in heights of the visible part. It starts from none in the first
// picture of a conversation, and grows by steps while the window is idle.
const OVERSCAN = 1.5;
const OVERSCAN_STEP = 0.35;
const FIRST_GUESS: Record<Turn['kind'], number> = { user: 90, answer: 340 };
// How many conversations keep their heights and their place until the window closes.
const VISITS = 40;

type Kind = Turn['kind'];

export interface Spacers {
	before: number;
	after: number;
}

// The message at the top edge of the view, and how far its top is below the edge.
export interface Place {
	key: string;
	offset: number;
}

// What a conversation keeps after the reader leaves it.
class Visit {
	readonly heights = new Map<string, { height: number; kind: Kind }>();
	readonly sum: Record<Kind, number> = { user: 0, answer: 0 };
	readonly count: Record<Kind, number> = { user: 0, answer: 0 };
	// Null: the reader was at the end.
	place: Place | null = null;

	// The average of the drawn messages of the same kind is the best guess for one that was not drawn yet.
	height(key: string, kind: Kind): number {
		return this.heights.get(key)?.height ?? (this.count[kind] > 0 ? this.sum[kind] / this.count[kind] : FIRST_GUESS[kind]);
	}

	set(key: string, kind: Kind, height: number): boolean {
		const old = this.heights.get(key);
		if (old && Math.abs(old.height - height) < 0.5) return false;
		if (old) {
			this.sum[old.kind] -= old.height;
			this.count[old.kind] -= 1;
		}
		this.heights.set(key, { height, kind });
		this.sum[kind] += height;
		this.count[kind] += 1;
		return true;
	}
}

const visits = new Map<string, Visit>();

function visitOf(conversation: string): Visit {
	const visit = visits.get(conversation) ?? new Visit();
	visits.delete(conversation);
	visits.set(conversation, visit);
	if (visits.size > VISITS) visits.delete(visits.keys().next().value!);
	return visit;
}

export class MessageWindow {
	start = $state(0);
	end = $state(0);
	// Changes when the space of the hidden messages follows the new heights.
	version = $state(0);
	#newer = false;
	#visit = new Visit();
	#overscan = 0;
	// Every message of a short conversation is drawn, and stays so.
	#whole = false;

	// Another conversation opens, with the heights that it had on the last visit. Draws the messages around the place where the
	// reader left it, or the last ones. Returns that place, or null for the end.
	open(conversation: string, visible: number, keys: readonly string[], kinds: readonly Kind[]): Place | null {
		this.#visit = visitOf(conversation);
		this.#overscan = 0;
		this.#whole = false;
		this.#set(0, 0);
		this.version += 1;
		const place = this.#visit.place;
		const at = place ? keys.indexOf(place.key) : -1;
		if (at < 0) this.showEnd(keys.length, visible, keys, kinds);
		else this.showAt(at, visible, keys, kinds);
		return at < 0 ? null : place;
	}

	// Where the reader is now, for the next visit. Null: at the end.
	keep(place: Place | null): void {
		this.#visit.place = place;
	}

	#height(keys: readonly string[], kinds: readonly Kind[], at: number): number {
		return this.#visit.height(keys[at] ?? '', kinds[at] ?? 'answer');
	}

	#set(start: number, end: number): void {
		if (start !== this.start) this.start = start;
		if (end !== this.end) this.end = end;
	}

	// The messages to draw in a short conversation never get fewer. Two parts that do not touch would leave a hole, so then only
	// the new one stays.
	#show(start: number, end: number, count: number): void {
		if (count <= DRAW_ALL && this.start < this.end && start <= this.end && end >= this.start) {
			start = Math.min(start, this.start);
			end = Math.min(count, Math.max(end, this.end));
		}
		this.#whole = count <= DRAW_ALL && start === 0 && end === count;
		this.#set(start, end);
	}

	// True when nothing is left to draw while the window is idle.
	complete(count: number): boolean {
		if (count > DRAW_ALL) return this.#overscan === OVERSCAN;
		this.#whole ||= this.start === 0 && this.end >= count;
		return this.#whole;
	}

	// Draws one more message next to the drawn ones.
	add(side: 'above' | 'below'): void {
		if (side === 'above') this.start = Math.max(0, this.start - 1);
		else this.end += 1;
	}

	// The next step while the window is idle. The caller chooses the messages again after it.
	widen(count: number): void {
		this.#overscan = Math.min(OVERSCAN, this.#overscan + OVERSCAN_STEP);
		if (count <= DRAW_ALL) this.add(this.start > 0 ? 'above' : 'below');
	}

	spacers(keys: readonly string[], kinds: readonly Kind[]): Spacers {
		let before = 0;
		for (let i = 0; i < this.start; i++) before += this.#height(keys, kinds, i) + GAP;
		let after = 0;
		for (let i = this.end; i < keys.length; i++) after += this.#height(keys, kinds, i) + GAP;
		// The flex gap between the spacer and the next message is already there.
		return { before: Math.max(0, before - GAP), after: Math.max(0, after - GAP) };
	}

	// Draws the last messages, enough to fill the visible part and the margin above it.
	showEnd(count: number, visible: number, keys: readonly string[], kinds: readonly Kind[]): void {
		if (this.#whole && count <= DRAW_ALL) return this.#set(0, count);
		let start = count;
		let filled = 0;
		while (start > 0 && filled < visible * (1 + this.#overscan)) {
			start -= 1;
			filled += this.#height(keys, kinds, start) + GAP;
		}
		this.#show(start, count, count);
	}

	// Draws one message with the ones around it, wherever the list is scrolled now.
	showAt(index: number, visible: number, keys: readonly string[], kinds: readonly Kind[]): void {
		const n = keys.length;
		if (this.#whole && n <= DRAW_ALL) return this.#set(0, n);
		const height = (at: number) => this.#height(keys, kinds, at) + GAP;
		let start = index;
		for (let above = 0; start > 0 && above < visible * this.#overscan; above += height(start)) start -= 1;
		let end = index;
		for (let below = 0; end < n && below < visible * (1 + this.#overscan); end++) below += height(end);
		this.#show(start, Math.max(end, index + 1), n);
	}

	// The number of turns changed and the reader is not at the end: the window stays where it was.
	clamp(count: number): void {
		if (this.#whole && count <= DRAW_ALL) return this.#set(0, count);
		const start = Math.max(0, Math.min(this.start, count - 1));
		this.#set(start, Math.min(Math.max(this.end, start + 1), count));
	}

	// New heights from the drawn messages, also after the column got another width. The others keep the height they had then: it
	// is closer than a guess, so the text in sight does not move. Returns true when one changed.
	measured(entries: readonly ResizeObserverEntry[]): boolean {
		let changed = false;
		for (const entry of entries) {
			const element = entry.target as HTMLElement;
			const key = element.dataset.message;
			const height = entry.borderBoxSize[0]?.blockSize ?? element.offsetHeight;
			// A message whose text is not drawn yet is not its true height: the guess stays until it is.
			if (!key || height <= 0 || element.querySelector('.md:not([data-ready])')) continue;
			if (this.#visit.set(key, element.classList.contains('msg-user') ? 'user' : 'answer', height)) changed = true;
		}
		this.#newer ||= changed;
		return changed;
	}

	// The space of the hidden messages follows the heights that came. Only at the start of a frame: a change after its layout would
	// show the text in a wrong place until the next one.
	settle(): void {
		if (!this.#newer) return;
		this.#newer = false;
		this.version += 1;
	}

	// Chooses the messages to draw from the scroll position. Every place comes from the same heights as the spacers, so
	// the list is where this count says it is: from the top of the spacer before the messages, or of the first message.
	update(box: HTMLElement, keys: readonly string[], kinds: readonly Kind[]): void {
		const n = keys.length;
		if (this.#whole && n <= DRAW_ALL) return this.#set(0, n);
		const visible = box.clientHeight || 800;
		const first = box.querySelector<HTMLElement>('.msgs-inner > .spacer, .msgs-inner > [data-message]');
		if (!first) return this.showEnd(n, visible, keys, kinds);
		const low = box.scrollTop - visible * this.#overscan;
		const high = box.scrollTop + visible * (1 + this.#overscan);
		let y = first.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
		let start = 0;
		while (start < n - 1 && y + this.#height(keys, kinds, start) < low) {
			y += this.#height(keys, kinds, start) + GAP;
			start += 1;
		}
		let end = start;
		while (end < n && y < high) {
			y += this.#height(keys, kinds, end) + GAP;
			end += 1;
		}
		this.#show(start, Math.max(end, start + 1), n);
	}
}
