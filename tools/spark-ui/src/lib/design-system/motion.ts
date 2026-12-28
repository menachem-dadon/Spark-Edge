// The motion engine: every movement of the app is a spring. A spring follows the clock and not the frames, so it takes the same
// time on every screen and on a busy computer, and it remembers its speed when its target changes on the way.

export interface Spring {
	stiffness: number;
	damping: number;
}

export type SpringName = 'snappy' | 'smooth' | 'lively' | 'thumb';

// snappy: small parts that answer a press, and everything that leaves. smooth: panels, windows and screens that come in.
// lively: what a hand throws, with a small swing at the end. thumb: only the thumb of a slider, quick and with a swing of 14%.
export const springDefaults: Readonly<Record<SpringName, Spring>> = {
	snappy: { stiffness: 420, damping: 36 },
	smooth: { stiffness: 220, damping: 28 },
	lively: { stiffness: 320, damping: 24 },
	thumb: { stiffness: 1909, damping: 46.28 }
};
// The ones in use. The gallery changes them, to feel other values in the whole window.
export const springs: Record<SpringName, Spring> = structuredClone(springDefaults) as Record<SpringName, Spring>;

// How fast a thumb closes the distance to the hand that holds it: 45% in each frame of a 120 Hz screen.
const HAND_RATE = 71.74;

// One frame of a 120 Hz screen, in seconds.
const FRAME = 1 / 120;
// A spring is at rest when this part of the way is left.
const REST = 0.002;
// What closes is gone after this long (tokens.ts, --m-out).
export const OUT_MS = 160;
// With less motion, what comes in or leaves fades for this long and nothing moves.
export const FADE_MS = 100;

// Less motion: the setting of Settings > Appearance (and power saving) or the choice of Windows. CSS stops the
// animations by itself (base.css); motion that code makes asks here first.
export function reducedMotion(): boolean {
	return document.documentElement.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface Motion {
	// How far from the target, and how fast it changes in a second.
	offset: number;
	velocity: number;
}

// Where a spring is after some time. This is the exact solution, so one long step gives the same place as many short ones.
export function springAt({ stiffness, damping }: Spring, offset: number, velocity: number, seconds: number): Motion {
	const decay = damping / 2;
	const inside = stiffness - decay * decay;
	if (inside > 1e-6) {
		const turn = Math.sqrt(inside);
		const fade = Math.exp(-decay * seconds);
		const cos = Math.cos(turn * seconds);
		const sin = Math.sin(turn * seconds);
		const side = (velocity + decay * offset) / turn;
		return { offset: fade * (offset * cos + side * sin), velocity: fade * ((side * turn - decay * offset) * cos - (offset * turn + decay * side) * sin) };
	}
	if (inside > -1e-6) {
		const fade = Math.exp(-decay * seconds);
		const slope = velocity + decay * offset;
		return { offset: fade * (offset + slope * seconds), velocity: fade * (slope - decay * (offset + slope * seconds)) };
	}
	// A damping over the critical one: two decays and no swing.
	const root = Math.sqrt(-inside);
	const slow = -decay + root;
	const quick = -decay - root;
	const first = (velocity - quick * offset) / (slow - quick);
	const second = offset - first;
	const a = first * Math.exp(slow * seconds);
	const b = second * Math.exp(quick * seconds);
	return { offset: a + b, velocity: slow * a + quick * b };
}

// The time until the whole way is done, in seconds, with a limit for a spring that hardly stops.
export function settleTime(spring: Spring): number {
	let last = 0;
	for (let step = 1; step <= 3 / FRAME; step++) {
		if (Math.abs(springAt(spring, 1, 0, step * FRAME).offset) > REST) last = step;
	}
	return (last + 1) * FRAME;
}

// How far over its target a spring goes, as a part of the way.
export function overshoot({ stiffness, damping }: Spring): number {
	const inside = stiffness - (damping * damping) / 4;
	return inside > 0 ? Math.exp((-Math.PI * damping) / 2 / Math.sqrt(inside)) : 0;
}

// The spring as a CSS curve, with a point for every frame of a 120 Hz screen.
export function springCurve(spring: Spring): string {
	const steps = Math.round(settleTime(spring) / FRAME);
	const points = Array.from({ length: steps + 1 }, (_, step) => (step === steps ? 1 : Number((1 - springAt(spring, 1, 0, step * FRAME).offset).toFixed(4))));
	return `linear(${points.join(', ')})`;
}

export const springDuration = (spring: Spring): string => `${Math.round(settleTime(spring) * 1000)}ms`;

// Another feel for one spring, for this window until it closes. CSS and code change together.
export function tuneSpring(name: SpringName, value: Spring): void {
	springs[name] = { ...value };
	const style = document.documentElement.style;
	style.setProperty(`--spring-${name}`, springCurve(value));
	style.setProperty(`--m-${name}`, springDuration(value));
}

// Moves one number and draws it in every frame: under a hand it follows the hand, and when the hand lets go it keeps the speed
// it has and settles on its target.
export class Mover {
	value: number;
	velocity = 0;
	target: number;
	// The longest step of one frame, for a way that is left. None unless the owner sets it.
	limit: ((left: number) => number) | undefined;
	// The shortest time between two steps, in milliseconds. A slow way needs no more than 60 of them in a second, also on a fast
	// screen: every step is a new picture, and it takes time from a model that works on the same computer.
	gap: (() => number) | undefined;
	#held = false;
	#frame = 0;
	#last = 0;
	readonly #draw: (value: number) => void;
	readonly #spring: () => Spring;
	// Closer than this it is there.
	readonly #near: number;

	constructor(value: number, draw: (value: number) => void, spring: () => Spring, near = 0.0008) {
		this.value = this.target = value;
		this.#draw = draw;
		this.#spring = spring;
		this.#near = near;
	}

	follow(target: number): void {
		this.#held = true;
		this.#go(target);
	}

	settle(target: number): void {
		this.#held = false;
		this.#go(target);
	}

	stop(): void {
		cancelAnimationFrame(this.#frame);
		this.#frame = 0;
		this.#last = 0;
	}

	get moving(): boolean {
		return this.#frame !== 0;
	}

	// What the number counts from has moved: the place and the target move with it, and the speed goes on.
	shift(by: number): void {
		this.value += by;
		this.target += by;
	}

	#go(target: number): void {
		this.target = target;
		if (reducedMotion()) this.#arrive();
		else if (!this.#frame) this.#frame = requestAnimationFrame(this.#step);
	}

	#arrive(): void {
		this.stop();
		this.value = this.target;
		this.velocity = 0;
		this.#draw(this.value);
	}

	readonly #step = (now: number): void => {
		if (this.#last && now - this.#last < (this.gap?.() ?? 0)) return void (this.#frame = requestAnimationFrame(this.#step));
		// The first frame after a rest moves at once, as if the frame before it was there.
		const seconds = this.#last ? Math.max(0, now - this.#last) / 1000 : FRAME;
		this.#last = now;
		const offset = this.value - this.target;
		if (this.#held) {
			const left = offset * Math.exp(-HAND_RATE * seconds);
			this.value = this.target + left;
			this.velocity = -HAND_RATE * left;
		} else {
			const next = springAt(this.#spring(), offset, this.velocity, seconds);
			const step = next.offset - offset;
			const longest = this.limit?.(Math.abs(offset)) ?? Infinity;
			const short = Math.abs(step) > longest;
			this.value += short ? Math.sign(step) * longest : step;
			this.velocity = short ? (Math.sign(step) * longest) / seconds : next.velocity;
		}
		if (Math.abs(this.value - this.target) < this.#near && Math.abs(this.velocity) * FRAME < this.#near) return this.#arrive();
		this.#draw(this.value);
		this.#frame = requestAnimationFrame(this.#step);
	};
}

// Movement of parts of the page. The layout changes once, and the browser moves the pictures of the parts by itself, without a
// new layout in every frame.
interface Run extends Motion {
	animation: Animation;
	spring: Spring;
}
const runs = new WeakMap<HTMLElement, Run>();

const startEdge = (node: HTMLElement) => {
	const box = node.getBoundingClientRect();
	return document.documentElement.dir === 'rtl' ? box.right : box.left;
};
const isAway = (node: HTMLElement) => node.hasAttribute('data-away');

function speedOf(node: HTMLElement): number {
	const run = runs.get(node);
	if (!run) return 0;
	return springAt(run.spring, run.offset, run.velocity, Number(run.animation.currentTime ?? 0) / 1000).velocity;
}

function play(node: HTMLElement, frames: Keyframe[], duration: number, start: Omit<Run, 'animation'>): void {
	const animation = node.animate(frames, { duration, easing: 'linear' });
	runs.set(node, { ...start, animation });
	// A panel that leaves stays in sight until it is out (base.css).
	node.dataset.moving = '';
	const done = () => {
		if (runs.get(node)?.animation !== animation) return;
		runs.delete(node);
		delete node.dataset.moving;
	};
	animation.onfinish = done;
	animation.oncancel = done;
}

// Call it before a change with the parts that the change moves, and call its answer right after the change: every part goes from
// where it was on the screen to its new place. A panel with data-away is closed: it leaves to that side, or comes back from it.
// A second change on the way starts from the place and the speed of that moment, and a part that a hand let go of has the speed of
// the hand, in pixels a second.
export function glide(nodes: Iterable<HTMLElement>, thrown?: { node: HTMLElement; velocity: number }): (spring: Spring) => void {
	const before = [...nodes].map((node) => ({ node, x: startEdge(node), speed: node === thrown?.node ? thrown.velocity : speedOf(node), away: isAway(node) }));
	return (spring) => {
		const parts = before.filter(({ node }) => node.isConnected);
		for (const { node } of parts) runs.get(node)?.animation.cancel();
		const moves = parts.map((part) => {
			const away = isAway(part.node);
			// Only a panel has a transform of its own: the way out.
			const rest = away ? new DOMMatrixReadOnly(getComputedStyle(part.node).transform).m41 : 0;
			return { ...part, rest, offset: part.x - startEdge(part.node), leaves: away && !part.away, comes: !away && part.away, hidden: away && part.away };
		});
		const less = reducedMotion();
		for (const { node, rest, offset, speed, leaves, comes, hidden } of moves) {
			if (hidden) continue;
			const at = (x: number) => `translateX(${x.toFixed(2)}px)`;
			if (less) {
				const still = { offset: 0, velocity: 0, spring };
				if (leaves) play(node, [{ opacity: 1, transform: at(rest + offset) }, { opacity: 0, transform: at(rest + offset) }], FADE_MS, still);
				if (comes) play(node, [{ opacity: 0 }, { opacity: 1 }], FADE_MS, still);
				continue;
			}
			if (Math.abs(offset) < 0.5 && Math.abs(speed) < 1 && !leaves) continue;
			const time = settleTime(spring);
			const steps = Math.round(time / FRAME);
			const frames = Array.from({ length: steps + 1 }, (_, step) => ({ transform: at(rest + (step === steps ? 0 : springAt(spring, offset, speed, step * FRAME).offset)) }));
			play(node, frames, time * 1000, { offset, velocity: speed, spring });
		}
	};
}

// The first picture of a panel takes the graphics card about a tenth of a second, so the first opening would jump. This draws the
// closed panels once, out of sight, while nothing else happens. Returns what stops it.
export function drawAhead(nodes: () => Iterable<HTMLElement>): () => void {
	let frame = 0;
	const idle = requestIdleCallback(() => {
		const closed = [...nodes()].filter((node) => isAway(node) && !runs.has(node));
		for (const node of closed) node.dataset.moving = '';
		frame = requestAnimationFrame(() => {
			frame = requestAnimationFrame(() => {
				for (const node of closed) if (!runs.has(node)) delete node.dataset.moving;
			});
		});
	});
	return () => {
		cancelIdleCallback(idle);
		cancelAnimationFrame(frame);
	};
}

type Transition = { duration: number; easing?: (t: number) => number; css: (t: number) => string };

// Svelte transitions for what is not on the page while it is closed. A panel comes in over the end side of its box, and leaves
// faster than it came.
export function sheet(node: HTMLElement): (options?: { direction: 'in' | 'out' }) => Transition {
	return ({ direction } = { direction: 'in' }) => {
		if (reducedMotion()) return dim();
		const spring = direction === 'in' ? springs.smooth : springs.snappy;
		const time = settleTime(spring);
		const width = node.offsetWidth * (document.documentElement.dir === 'rtl' ? -1 : 1);
		return { duration: time * 1000, easing: (t) => (t >= 1 ? 1 : 1 - springAt(spring, 1, 0, t * time).offset), css: (t) => `transform: translateX(${((1 - t) * width).toFixed(2)}px)` };
	};
}

// One part that comes from further down the screen to its place, such as a question that leaves the message box. What was there
// before does not fade.
export function rise(node: HTMLElement, by: number, spring: Spring, fades = true): Animation | undefined {
	if (reducedMotion()) return fades ? node.animate([{ opacity: 0 }, { opacity: 1 }], FADE_MS) : undefined;
	const time = settleTime(spring);
	const steps = Math.round(time / FRAME);
	const frames = Array.from({ length: steps + 1 }, (_, step) => ({
		translate: `0 ${(step === steps ? 0 : springAt(spring, by, 0, step * FRAME).offset).toFixed(2)}px`,
		...(fades ? { opacity: Math.min(1, (step * FRAME * 1000) / FADE_MS) } : {})
	}));
	return node.animate(frames, { duration: time * 1000, easing: 'linear' });
}

// One icon turns into another in the same place: the old one shrinks into its middle, and the new one grows out of it.
export function swap(_node: Element): (options?: { direction: 'in' | 'out' }) => Transition {
	return ({ direction } = { direction: 'in' }) => {
		if (reducedMotion()) return dim();
		const time = settleTime(springs.snappy) * (direction === 'in' ? 1 : 0.6);
		return { duration: time * 1000, easing: (t) => (t >= 1 ? 1 : 1 - springAt(springs.snappy, 1, 0, t * time).offset), css: (t) => `opacity: ${t}; transform: scale(${0.4 + 0.6 * t}) rotate(${(1 - t) * (direction === 'in' ? -45 : 45)}deg)` };
	};
}

// A small part over the page, such as the button that goes to the last message: it grows out of its place, and leaves faster.
export function pop(_node: Element): (options?: { direction: 'in' | 'out' }) => Transition {
	return ({ direction } = { direction: 'in' }) => {
		if (reducedMotion()) return dim();
		const time = settleTime(springs.snappy) * (direction === 'in' ? 1 : 0.6);
		return { duration: time * 1000, easing: (t) => (t >= 1 ? 1 : 1 - springAt(springs.snappy, 1, 0, t * time).offset), css: (t) => `opacity: ${t}; transform: translateY(${(1 - t) * 10}px) scale(${0.7 + 0.3 * t})` };
	};
}

// A list that opens over the page from the part under it, such as the suggestions over the message box. For parts that Svelte adds
// and removes by itself; the menus and windows do the same in CSS (base.css, data-fades).
export function unfold(_node: Element): (options?: { direction: 'in' | 'out' }) => Transition {
	return ({ direction } = { direction: 'in' }) => {
		if (reducedMotion()) return dim();
		const comes = direction === 'in';
		const time = comes ? settleTime(springs.snappy) : OUT_MS / 1000;
		const from = comes ? 0.94 : 0.97;
		return { duration: time * 1000, easing: comes ? (t) => (t >= 1 ? 1 : 1 - springAt(springs.snappy, 1, 0, t * time).offset) : undefined, css: (t) => `opacity: ${Math.min(1, t * (comes ? 3 : 1))}; scale: ${from + (1 - from) * t}` };
	};
}

// A part that opens in the middle of a panel or a window and moves what is under it. The page is laid out for every picture, which
// is cheap there. In the column of a long conversation it is not, and stretch() is for that (column.ts).
export function fold(node: Element): (options?: { direction: 'in' | 'out' }) => Transition {
	// The size of the part when nothing moves. A second press on the way asks again, and then its height is not the whole one.
	let whole: ReturnType<typeof measure> | undefined;
	const measure = () => {
		const own = getComputedStyle(node);
		const parent = node.parentElement ? getComputedStyle(node.parentElement) : own;
		// The gap of a grid comes and goes at once, so the margin gives it back.
		const gap = node.previousElementSibling && (parent.display.endsWith('grid') || (parent.display.endsWith('flex') && parent.flexDirection === 'column')) ? parseFloat(parent.rowGap) || 0 : 0;
		const names = ['padding-top', 'padding-bottom', 'border-top-width', 'border-bottom-width', 'margin-bottom'];
		return { height: (node as HTMLElement).offsetHeight, gap, top: parseFloat(own.marginTop) || 0, styles: names.map((name): [string, number] => [name, parseFloat(own.getPropertyValue(name)) || 0]) };
	};
	return ({ direction } = { direction: 'in' }) => {
		if (reducedMotion()) return dim();
		const { height, gap, top, styles } = (whole ??= measure());
		const comes = direction === 'in';
		const time = comes ? settleTime(springs.snappy) : OUT_MS / 1000;
		return {
			duration: time * 1000,
			easing: comes ? (t) => (t >= 1 ? 1 : 1 - springAt(springs.snappy, 1, 0, t * time).offset) : undefined,
			css: (t) => {
				const part = Math.min(1, t);
				return `box-sizing: border-box; min-height: 0; overflow: clip; opacity: ${Math.min(1, t * 2)}; height: ${part * height}px; margin-top: ${part * top - (1 - part) * gap}px; ${styles.map(([name, value]) => `${name}: ${part * value}px`).join('; ')}`;
			}
		};
	};
}

// One line takes the place of another: the old one goes up and out, and the new one comes from under it.
export function roll(_node: Element): (options?: { direction: 'in' | 'out' }) => Transition {
	return ({ direction } = { direction: 'in' }) => {
		if (reducedMotion()) return dim();
		const time = settleTime(springs.smooth);
		const side = direction === 'in' ? 1 : -1;
		return { duration: time * 1000, easing: (t) => (t >= 1 ? 1 : 1 - springAt(springs.smooth, 1, 0, t * time).offset), css: (t) => `opacity: ${t}; transform: translateY(${((1 - t) * side * 100).toFixed(2)}%)` };
	};
}

// What gives its place to something else in the same column. It stays where it was, out of the layout, while it fades: call
// holdPlace before the change.
const held = new WeakMap<HTMLElement, { top: number; height: number }>();
export function holdPlace(nodes: Iterable<HTMLElement>): void {
	for (const node of nodes) held.set(node, { top: node.offsetTop, height: node.offsetHeight });
}
const OUT_OF_LAYOUT = ['position', 'z-index', 'top', 'width', 'height', 'min-height'] as const;
export function yieldPlace(node: HTMLElement): Transition {
	const { top, height } = held.get(node) ?? { top: node.offsetTop, height: node.offsetHeight };
	const values = ['absolute', '-1', `${top}px`, '100%', `${height}px`, '0'];
	OUT_OF_LAYOUT.forEach((name, index) => node.style.setProperty(name, values[index]!));
	return { duration: FADE_MS, css: (t) => `opacity: ${t}` };
}
export function takePlace(node: HTMLElement): Transition {
	for (const name of OUT_OF_LAYOUT) node.style.removeProperty(name);
	return dim();
}

export function dim(_node?: Element): Transition {
	return { duration: reducedMotion() ? FADE_MS : 180, css: (t) => `opacity: ${t}` };
}
