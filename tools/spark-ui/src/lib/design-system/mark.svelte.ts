// The mark of the chosen item in a group: a tab, a place in the side bar, a result of a search. At rest the chosen item draws the
// mark itself, so it always fits its words, its size and its theme. When another item is chosen, a copy of that mark leaves the old
// item, stretches a little on the way and lands on the new one. Only a choice moves it: another width, language or text size does not.
import { untrack } from 'svelte';
import { reducedMotion, settleTime, springAt, springs, type Motion, type Spring } from './motion';

const FRAME = 1 / 120;
const SIDES = ['left', 'right', 'top', 'bottom'] as const;
type Side = (typeof SIDES)[number];
type Box = Record<Side, number>;
type Flight = Record<Side, Motion & { spring: Spring }>;

// The side that goes first is quick, and the other one follows a little later: this is the stretch.
const follower = (): Spring => ({ stiffness: springs.snappy.stiffness * 0.62, damping: springs.snappy.damping * 0.8 });

const each = <T>(value: (side: Side) => T) => Object.fromEntries(SIDES.map((side) => [side, value(side)])) as Record<Side, T>;

interface Options {
	// Tabs that are built again when their screen changes: the mark goes on from where the last ones with this name had it.
	key?: string;
	// The longest way, in heights of an item. Arrow keys that are held down choose faster than any mark can follow.
	reach?: number;
	// When this changes, the items themselves are other ones, and a mark on its way has nowhere to go: it lands at once.
	items?: () => unknown;
}

// The marks by their key, while they are on the page and a moment after it.
const last = new Map<string, { mark: Mark; gone: number }>();
const REBUILD_MS = 250;

class Mark {
	readonly #box: HTMLElement;
	readonly #chosen: string;
	readonly #options: Options;
	#ghost: HTMLElement | undefined;
	#item: HTMLElement | undefined;
	#animation: Animation | undefined;
	#flight: Flight | undefined;
	// Where the mark is going, or where it is.
	#to: Box | undefined;
	#from: { box: Box; speed: Box; old: HTMLElement | null } | undefined;

	constructor(box: HTMLElement, chosen: string, options: Options) {
		this.#box = box;
		this.#chosen = `${chosen}:not([data-mark])`;
		this.#options = options;
		box.dataset.markBox = '';
		const { key } = options;
		if (!key) return;
		const before = last.get(key);
		last.set(key, { mark: this, gone: 0 });
		const item = this.#find();
		if (!item) return;
		const from = before && (!before.gone || performance.now() - before.gone < REBUILD_MS) ? before.mark.#now() : undefined;
		if (from) this.#fly(item, { ...from, old: null });
		else this.#to = this.#measure(item);
	}

	before(): void {
		const old = this.#find();
		const now = this.#now(old);
		this.#from = now && { ...now, old };
	}

	after(): void {
		const from = this.#from;
		this.#from = undefined;
		const item = this.#find();
		if (item && from) this.#fly(item, from);
		else this.#land();
	}

	end(): void {
		const { key } = this.#options;
		const mine = key ? last.get(key) : undefined;
		if (mine?.mark === this) mine.gone = performance.now();
		// The next one with this key may still ask where the mark is, so the way stays known.
		this.#clean();
	}

	rest(): void {
		if (this.#flight) this.#land();
	}

	readonly #find = () => this.#box.querySelector<HTMLElement>(this.#chosen);

	// In the place of the box that scrolls, and also right while the box itself grows or shrinks.
	#measure(item: HTMLElement): Box {
		const box = this.#box.getBoundingClientRect();
		const place = item.getBoundingClientRect();
		const scale = box.width / this.#box.offsetWidth || 1;
		const left = (place.left - box.left) / scale - this.#box.clientLeft + this.#box.scrollLeft;
		const top = (place.top - box.top) / scale - this.#box.clientTop + this.#box.scrollTop;
		return { left, top, right: left + place.width / scale, bottom: top + place.height / scale };
	}

	#now(item: HTMLElement | null = null): { box: Box; speed: Box } | undefined {
		const flight = this.#flight;
		const to = this.#to;
		if (flight && to) {
			const seconds = Number(this.#animation?.currentTime ?? 0) / 1000;
			const at = each((side) => springAt(flight[side].spring, flight[side].offset, flight[side].velocity, seconds));
			return { box: each((side) => to[side] + at[side].offset), speed: each((side) => at[side].velocity) };
		}
		const box = item ? this.#measure(item) : to;
		return box && { box, speed: each(() => 0) };
	}

	#fly(item: HTMLElement, { box: from, speed, old }: { box: Box; speed: Box; old: HTMLElement | null }): void {
		this.#clean();
		const to = (this.#to = this.#measure(item));
		if (reducedMotion() || matchMedia('(forced-colors: active)').matches || to.right <= to.left) return;
		const start = this.#near(from, to);
		const way = { x: to.left + to.right - start.left - start.right, y: to.top + to.bottom - start.top - start.bottom };
		if (Math.abs(way.x) < 1 && Math.abs(way.y) < 1) return;
		const late: Record<Side, boolean> = { left: way.x > 1, right: way.x < -1, top: way.y > 1, bottom: way.y < -1 };
		const behind = follower();
		const flight = (this.#flight = each((side) => ({ offset: start[side] - to[side], velocity: speed[side], spring: late[side] ? behind : springs.snappy })));

		const ghost = item.cloneNode(false) as HTMLElement;
		for (const name of ['id', 'href', 'style', 'aria-controls']) ghost.removeAttribute(name);
		ghost.inert = true;
		ghost.dataset.mark = '';
		const width = to.right - to.left;
		const height = to.bottom - to.top;
		Object.assign(ghost.style, { left: `${to.left}px`, top: `${to.top}px`, width: `${width}px`, height: `${height}px` });
		this.#ghost = ghost;
		this.#item = item;
		// The two items lose and get the mark at once, without the fade of a hover.
		if (old && old !== item) this.#still(old);
		item.dataset.markDue = '';
		this.#still(item);
		this.#box.append(ghost);

		const time = settleTime(behind);
		const steps = Math.round(time / FRAME);
		const frames = Array.from({ length: steps + 1 }, (_, step) => {
			const at = each((side) => (step === steps ? 0 : springAt(flight[side].spring, flight[side].offset, flight[side].velocity, step * FRAME).offset));
			const scale = [(width + at.right - at.left) / width, (height + at.bottom - at.top) / height].map((value) => Math.max(0.1, value).toFixed(4));
			return { transform: `translate(${at.left.toFixed(2)}px, ${at.top.toFixed(2)}px) scale(${scale.join(', ')})` };
		});
		const animation = (this.#animation = ghost.animate(frames, { duration: time * 1000, easing: 'linear' }));
		animation.onfinish = () => {
			if (this.#animation === animation) this.#land();
		};
	}

	#near(from: Box, to: Box): Box {
		const most = (this.#options.reach ?? Infinity) * (to.bottom - to.top);
		const way = to.top - from.top;
		if (Math.abs(way) <= most) return from;
		const by = way - Math.sign(way) * most;
		return { ...from, top: from.top + by, bottom: from.bottom + by };
	}

	// The item is as it is now, and nothing of it fades to there.
	#still(item: HTMLElement): void {
		item.style.transitionProperty = 'color';
		void getComputedStyle(item).backgroundColor;
		item.style.transitionProperty = '';
	}

	#land(): void {
		this.#clean();
		this.#flight = undefined;
		this.#animation = undefined;
	}

	#clean(): void {
		this.#ghost?.remove();
		this.#ghost = undefined;
		const item = this.#item;
		this.#item = undefined;
		if (!item) return;
		delete item.dataset.markDue;
		this.#still(item);
	}
}

// Call while a component starts. `chosen` finds the chosen item in the box, and `value` is what is chosen.
export function slidingMark(box: () => HTMLElement | null | undefined, value: () => unknown, chosen: string, options: Options = {}): void {
	let mark: Mark | undefined;
	let shown = untrack(value);
	$effect.pre(() => {
		const next = value();
		if (next !== shown) untrack(() => mark?.before());
	});
	$effect(() => {
		const next = value();
		if (next === shown) return;
		shown = next;
		untrack(() => mark?.after());
	});
	if (options.items) {
		$effect(() => {
			options.items?.();
			untrack(() => mark?.rest());
		});
	}
	$effect(() => {
		const node = box();
		if (!node) return;
		const own = untrack(() => new Mark(node, chosen, options));
		mark = own;
		return () => {
			own.end();
			if (mark === own) mark = undefined;
		};
	});
}
