// A long list draws only the rows in sight, and a few more around them (windowing). The next drawn row carries the space of the
// rows before it that are not drawn, as a margin, so the scroll bar stays true and no row ever moves in the page while the list
// scrolls. The first two rows (the first can be a heading), the last one, and the one that was used last are always drawn: the Tab key
// goes on from them. A list that is not very long keeps every row it drew (the option "whole").
import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';

export interface ListRow {
	key: string;
	// Rows of one kind are about as tall as each other.
	kind: string;
}

interface Options<Row extends ListRow> {
	// The list keeps its heights under this name until the window closes.
	name: string;
	rows: () => readonly Row[];
	// Holds the rows one after the other, each with its key in data-row. A row has no margin of its own above or below it.
	list: () => HTMLElement | null;
	// How tall a row is, until one of its kind was drawn.
	guess: (kind: string) => number;
	// More rows that stay drawn wherever the list is scrolled.
	keep?: () => Iterable<string>;
	// A grid: how many rows stand side by side in this width, which kinds take a whole line, and the space between two lines.
	columns?: (width: number) => number;
	wide?: (kind: string) => boolean;
	gap?: () => number;
	// A list of up to this many rows keeps every row it drew, and draws the others in idle moments. So no row is built again when the
	// list scrolls back to it.
	whole?: number;
}

// How far above and below the visible part rows are drawn, in heights of that part. The first picture has none of them, and they
// come by steps while the window is idle.
const OVERSCAN = 1;
const STEP = 0.25;
// A step that would hold a frame back waits, but not for long.
const STEP_MS = 8;
const STEP_WAIT = 120;
// What is far from the part in sight comes when the list stood still for a moment, and waits longer for a free frame.
const FAR_STILL = 300;
const FAR_WAIT = 500;

class Heights {
	readonly rows = new Map<string, { kind: string; height: number }>();
	readonly kinds = new Map<string, { sum: number; count: number }>();
	width = 0;
	// The visible part of the list, for the first picture of the next visit.
	seen = 0;

	set(key: string, kind: string, height: number): boolean {
		const old = this.rows.get(key);
		if (old && old.kind === kind && Math.abs(old.height - height) < 0.5) return false;
		if (old) this.#add(old.kind, -old.height, -1);
		this.#add(kind, height, 1);
		this.rows.set(key, { kind, height });
		return true;
	}

	#add(kind: string, height: number, count: number): void {
		const all = this.kinds.get(kind) ?? { sum: 0, count: 0 };
		this.kinds.set(kind, { sum: all.sum + height, count: all.count + count });
	}

	of({ key, kind }: ListRow, guess: (kind: string) => number): number {
		const own = this.rows.get(key);
		if (own?.kind === kind) return own.height;
		const all = this.kinds.get(kind);
		return all?.count ? all.sum / all.count : guess(kind);
	}

	clear(): void {
		this.rows.clear();
		this.kinds.clear();
	}
}
const known = new Map<string, Heights>();

// The area that scrolls this part of the page.
export function scrollerOf(node: HTMLElement): HTMLElement {
	for (let up = node.parentElement; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
	return document.documentElement;
}

// The index of the first number over `value`, in numbers that never get smaller.
function firstOver(numbers: Float64Array, value: number): number {
	let low = 0;
	let high = numbers.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if (numbers[middle]! > value) high = middle;
		else low = middle + 1;
	}
	return low;
}

// Make one while the component starts.
export class RowWindow<Row extends ListRow> {
	readonly #options: Options<Row>;
	readonly #heights: Heights;
	// Where the visible part starts, from the top of the list, and how tall it is.
	#top = $state(0);
	#tall = $state(0);
	#over = $state(0);
	#width = $state(0);
	#version = $state(0);
	#used = $state('');
	readonly #held = new SvelteSet<string>();
	// What a list that stays whole drew until now. Only #shown uses it, and it only grows, so it is no state.
	readonly #stay = new Set<string>();
	#release = 0;
	#idle = 0;
	#idleBy = 0;
	#movedAt = -Infinity;
	#frame = 0;
	#scroller: HTMLElement | null = null;

	readonly #rows = $derived.by(() => this.#options.rows());
	// The index of the first row of every line.
	readonly #lines = $derived.by(() => {
		const { columns, wide } = this.#options;
		const across = Math.max(1, columns?.(this.#width) ?? 1);
		const starts: number[] = [];
		let room = 0;
		this.#rows.forEach((row, index) => {
			const whole = across === 1 || wide?.(row.kind);
			if (whole || !room) starts.push(index);
			room = whole ? 0 : (room || across) - 1;
		});
		return starts;
	});
	// Where every line starts, and where the last one ends.
	readonly #tops = $derived.by(() => {
		void this.#version;
		const { guess, gap } = this.#options;
		const between = gap?.() ?? 0;
		const tops = new Float64Array(this.#lines.length + 1);
		this.#lines.forEach((start, line) => (tops[line + 1] = tops[line]! + this.#heights.of(this.#rows[start]!, guess) + between));
		return tops;
	});
	readonly #whole = $derived.by(() => this.#rows.length <= (this.#options.whole ?? 0));
	readonly #around = $derived((this.#whole ? this.#over : Math.min(OVERSCAN, this.#over)) * this.#tall);
	readonly #first = $derived(Math.max(0, firstOver(this.#tops, this.#top - this.#around) - 1));
	readonly #end = $derived(Math.min(this.#lines.length, Math.max(this.#first + 1, firstOver(this.#tops, this.#top + this.#tall + this.#around))));
	readonly #lineOf = $derived.by(() => {
		const lines = new Map<string, number>();
		this.#lines.forEach((start, line) => {
			for (let index = start; index < (this.#lines[line + 1] ?? this.#rows.length); index++) lines.set(this.#rows[index]!.key, line);
		});
		return lines;
	});
	// The lines to draw, in their order.
	readonly #shown = $derived.by(() => {
		const count = this.#lines.length;
		if (!count) return [];
		const lines = new Set([0, Math.min(1, count - 1), count - 1]);
		for (let line = this.#first; line < this.#end; line++) lines.add(line);
		for (const key of [...(this.#options.keep?.() ?? []), ...this.#held]) {
			const line = this.#lineOf.get(key);
			if (line !== undefined) lines.add(line);
		}
		const used = this.#lineOf.get(this.#used);
		if (used !== undefined) for (const line of [used - 1, used, used + 1]) if (line >= 0 && line < count) lines.add(line);
		if (this.#whole) {
			for (const key of this.#stay) {
				const line = this.#lineOf.get(key);
				if (line !== undefined) lines.add(line);
			}
			for (const line of lines) this.#stay.add(this.#rows[this.#lines[line]!]!.key);
		}
		return [...lines].sort((a, b) => a - b);
	});
	// The rows to draw, in their order.
	readonly drawn: readonly Row[] = $derived.by(() => this.#shown.flatMap((line) => this.#rows.slice(this.#lines[line], this.#lines[line + 1] ?? this.#rows.length)));
	readonly #spaces = $derived.by(() => {
		const spaces = new Map<string, { height: number; first: boolean }>();
		this.#shown.forEach((line, at) => {
			const next = at ? this.#shown[at - 1]! + 1 : 0;
			if (line === next) return;
			for (let index = this.#lines[line]!; index < (this.#lines[line + 1] ?? this.#rows.length); index++) spaces.set(this.#rows[index]!.key, { height: this.#tops[line]! - this.#tops[next]!, first: index === this.#lines[line] });
		});
		return spaces;
	});

	constructor(options: Options<Row>) {
		this.#options = options;
		this.#heights = known.get(options.name) ?? new Heights();
		known.set(options.name, this.#heights);
		this.#tall = this.#heights.seen || innerHeight;
		this.#width = this.#heights.width;
		$effect(() => {
			const list = options.list();
			if (!list) return;
			return untrack(() => this.#watch(list));
		});
	}

	// The space above a row for the ones before it that are not drawn, as a CSS length.
	space(key: string): string | undefined {
		const space = this.#spaces.get(key);
		return space ? `${space.height.toFixed(2)}px` : undefined;
	}

	// In a grid: the row comes after ones that are not drawn, so it has to start a line by itself. Without this the cards would flow
	// into the free places of the last drawn line.
	startsLine(key: string): boolean {
		return this.#spaces.get(key)?.first ?? false;
	}

	// Where a row stands, from the top of the list.
	placeOf(key: string): number | undefined {
		const line = this.#lineOf.get(key);
		return line === undefined ? undefined : this.#tops[line];
	}

	// Before the order of the rows changes in the page: the ones in sight stay drawn at their new places for a moment, so they can
	// slide there.
	hold(ms = 1000): void {
		const view = this.#scroller?.getBoundingClientRect();
		for (const row of this.#options.list()?.children ?? []) {
			const box = row.getBoundingClientRect();
			if (view && box.bottom > view.top && box.top < view.bottom) this.#held.add((row as HTMLElement).dataset.row ?? '');
		}
		clearTimeout(this.#release);
		this.#release = window.setTimeout(() => this.#held.clear(), ms);
	}

	// The area that scrolls the list.
	get scroller(): HTMLElement | null {
		return this.#scroller;
	}

	// After the rows changed, or the list moved in its area.
	look(): void {
		const list = this.#options.list();
		// Behind another screen nothing is drawn, and a question about its size would make the browser lay it out.
		if (!list?.checkVisibility() || !this.#scroller) return;
		const box = list.getBoundingClientRect();
		const view = this.#scroller.getBoundingClientRect();
		const top = view.top + this.#scroller.clientTop - box.top;
		const tall = this.#scroller.clientHeight;
		// Far from the drawn rows: first only what is in sight, for a quick picture.
		if (top + tall < this.#tops[this.#first]! || top > this.#tops[this.#end]!) this.#over = 0;
		if (Math.abs(top - this.#top) > 1) this.#movedAt = performance.now();
		this.#top = top;
		this.#tall = this.#heights.seen = tall;
		this.#fill();
	}

	#watch(list: HTMLElement): () => void {
		const stop = new AbortController();
		const rows = new Set<Element>();
		const sizes = new ResizeObserver((entries) => {
			if (!list.checkVisibility()) return;
			for (const { target, borderBoxSize } of entries) {
				const height = borderBoxSize[0]?.blockSize ?? 0;
				const width = borderBoxSize[0]?.inlineSize ?? 0;
				if (!height || !(target instanceof HTMLElement)) continue;
				if (target === list) {
					// Every row reports its height for the new width too.
					if (Math.abs(width - this.#heights.width) > 1) this.#heights.clear();
					this.#heights.width = width;
				} else if (target.dataset.row !== undefined) {
					this.#heights.set(target.dataset.row, target.dataset.kind ?? '', height);
				}
			}
			// The places follow at the start of a frame: a change after its layout would show the rows in a wrong place.
			this.#frame ||= requestAnimationFrame(() => {
				this.#frame = 0;
				this.#version += 1;
				this.#width = this.#heights.width;
				this.look();
			});
		});
		const find = () => {
			const scroller = scrollerOf(list);
			if (scroller === this.#scroller) return;
			if (this.#scroller) sizes.unobserve(this.#scroller);
			this.#scroller = scroller;
			sizes.observe(scroller);
		};
		find();
		sizes.observe(list, { box: 'border-box' });
		const observe = () => {
			for (const row of rows) {
				if (row.parentNode === list) continue;
				sizes.unobserve(row);
				rows.delete(row);
			}
			for (const row of list.children) {
				if (rows.has(row)) continue;
				rows.add(row);
				sizes.observe(row, { box: 'border-box' });
			}
		};
		observe();
		const changes = new MutationObserver(observe);
		changes.observe(list, { childList: true });
		const on = { passive: true, signal: stop.signal };
		document.addEventListener('scroll', (event) => event.target === this.#scroller && this.look(), { ...on, capture: true });
		addEventListener('resize', find, on);
		const use = (event: Event) => {
			const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-row]') : null;
			if (row?.parentNode === list) this.#used = row.dataset.row!;
		};
		list.addEventListener('focusin', use, on);
		list.addEventListener('pointerdown', use, on);
		this.look();
		return () => {
			stop.abort();
			changes.disconnect();
			sizes.disconnect();
			cancelAnimationFrame(this.#frame);
			cancelIdleCallback(this.#idle);
			clearTimeout(this.#release);
			this.#frame = this.#idle = 0;
			this.#scroller = null;
		};
	}

	#fill(): void {
		const more = this.#over >= OVERSCAN;
		if (this.#idle || (more && !this.#whole) || (this.#first === 0 && this.#end >= this.#lines.length)) return;
		this.#idleBy ||= performance.now() + (more ? FAR_WAIT : STEP_WAIT);
		this.#idle = requestIdleCallback(
			(deadline) => {
				this.#idle = 0;
				const now = performance.now();
				if ((more && now - this.#movedAt < FAR_STILL) || (deadline.timeRemaining() < STEP_MS && now < this.#idleBy)) return this.#fill();
				this.#idleBy = 0;
				this.#over = more ? this.#over + STEP : Math.min(OVERSCAN, this.#over + STEP);
				this.#fill();
			},
			{ timeout: STEP_WAIT }
		);
	}
}
