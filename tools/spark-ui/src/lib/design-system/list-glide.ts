// A long list whose rows change their order, come and go. The layout changes once, and then every row that shows slides from where
// it was. Only the rows in sight are measured and moved, so a list of thousands costs the same as a short one.
import { FADE_MS, reducedMotion, settleTime, springAt, springs, type Motion, type Spring } from './motion';

const FRAME = 1 / 120;
// A row that starts further than this many pixels out of sight comes from just behind the edge.
const BEHIND = 60;

interface Run extends Motion {
	animation: Animation;
	spring: Spring;
	aside: number;
}

// Where a row was: on the screen, and in the list without its movement.
interface Old {
	top: number;
	left: number;
	place: number;
	speed: number;
}

export interface ListGlide {
	// Before the list changes, and right after it. `fresh` are the rows that are new in the list.
	before(): void;
	after(fresh?: ReadonlySet<Element>): void;
	// The place that a row had before the change, for a row that leaves: from the top of the list, without its movement.
	placeOf(row: Element): number | undefined;
	// Something else moves this row from here on. How far it is from its place now.
	take(row: HTMLElement): { offset: number; aside: number } | undefined;
	// A hand let go of a row: it goes on with that speed, in pixels a second.
	thrown(row: HTMLElement, velocity: number): void;
	end(): void;
}

// `list` holds the rows one after the other and is positioned, and `view` is the area that scrolls.
export function listGlide(view: HTMLElement, list: HTMLElement): ListGlide {
	const runs = new Map<HTMLElement, Run>();
	let tops = new Map<HTMLElement, Old>();
	let focused: HTMLElement | null = null;
	const speeds = new Map<HTMLElement, number>();

	const rowAt = (index: number) => list.children[index] as HTMLElement;
	// The rows in sight, with a few more on both sides. They stand in order, so a search finds the first one.
	function inSight(): HTMLElement[] {
		const count = list.children.length;
		if (!count) return [];
		const window = view.getBoundingClientRect();
		const from = window.top - list.getBoundingClientRect().top;
		let low = 0;
		let high = count - 1;
		while (low < high) {
			const middle = (low + high) >> 1;
			const row = rowAt(middle);
			if (row.offsetTop + row.offsetHeight < from) low = middle + 1;
			else high = middle;
		}
		const rows: HTMLElement[] = [];
		for (let index = Math.max(0, low - 2); index < count; index++) {
			const row = rowAt(index);
			rows.push(row);
			if (row.offsetTop > from + window.height + 80) break;
		}
		return rows;
	}

	function speedOf(row: HTMLElement): number {
		const run = runs.get(row);
		return run ? springAt(run.spring, run.offset, run.velocity, Number(run.animation.currentTime ?? 0) / 1000).velocity : 0;
	}

	// `aside` is the way along the line, for a row that goes to another column of a grid.
	function play(row: HTMLElement, offset: number, velocity: number, spring: Spring, fresh = false, aside = 0): void {
		const time = settleTime(spring);
		const steps = Math.round(time / FRAME);
		const frames = Array.from({ length: steps + 1 }, (_, step): Keyframe => ({
			translate: `${(step === steps || !aside ? 0 : springAt(spring, aside, 0, step * FRAME).offset).toFixed(2)}px ${(step === steps ? 0 : springAt(spring, offset, velocity, step * FRAME).offset).toFixed(2)}px`,
			...(fresh ? { opacity: Math.min(1, (step * FRAME * 1000) / 160) } : {})
		}));
		const animation = row.animate(frames, { duration: time * 1000, easing: 'linear' });
		runs.set(row, { animation, offset, velocity, spring, aside });
		animation.onfinish = animation.oncancel = () => {
			if (runs.get(row)?.animation === animation) runs.delete(row);
		};
	}

	return {
		before() {
			const active = document.activeElement;
			focused = active instanceof HTMLElement && list.contains(active) ? active : null;
			tops = new Map();
			for (const row of new Set([...inSight(), ...runs.keys()])) {
				if (!row.isConnected) continue;
				const { top, left } = row.getBoundingClientRect();
				tops.set(row, { top, left, place: row.offsetTop, speed: speeds.get(row) ?? speedOf(row) });
			}
			speeds.clear();
		},
		after(fresh) {
			// A row that moved in the page lost the focus.
			if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
			focused = null;
			const window = view.getBoundingClientRect();
			for (const { animation } of [...runs.values()]) animation.cancel();
			const rows = [...new Set([...inSight(), ...tops.keys()])].filter((row) => row.isConnected && !row.hasAttribute('data-leaves'));
			const now = rows.map((row) => {
				const { top, left } = row.getBoundingClientRect();
				return { row, top, left, height: row.offsetHeight };
			});
			if (reducedMotion()) {
				for (const { row } of now) if (fresh?.has(row)) row.animate([{ opacity: 0 }, { opacity: 1 }], FADE_MS);
				return;
			}
			// A row that was out of sight and did not come from the server now goes with its neighbors.
			let near = 0;
			for (const { row, top, left, height } of now) {
				const was = tops.get(row);
				if (was) {
					near = was.top - top;
					const aside = was.left - left;
					if (Math.abs(near) > 0.5 || Math.abs(aside) > 0.5 || Math.abs(was.speed) > 1) play(row, near, was.speed, springs.smooth, false, aside);
				} else if (fresh?.has(row)) {
					if (top < window.bottom && top + height > window.top) play(row, -Math.min(height, 16), 0, springs.snappy, true);
				} else {
					const from = near > 0 ? Math.min(near, window.bottom + BEHIND - top) : Math.max(near, window.top - BEHIND - height - top);
					if (Math.abs(from) > 0.5) play(row, from, 0, springs.smooth);
				}
			}
		},
		placeOf: (row) => tops.get(row as HTMLElement)?.place,
		take(row) {
			const run = runs.get(row);
			if (!run) return undefined;
			run.animation.cancel();
			return { offset: run.offset, aside: run.aside };
		},
		thrown: (row, velocity) => void speeds.set(row, velocity),
		end() {
			for (const { animation } of [...runs.values()]) animation.cancel();
		}
	};
}
