// A box whose height changes while the reader works in it, as the message box: another line, an attached file, a recording. The
// layout changes once, and then the picture goes from the old edges to the new ones. The parts of the box and what stands around it
// slide, and its face, a ::before that shows only meanwhile, stretches between them. All the changes go through here.
import { reducedMotion, settleTime, springAt, springs, type Motion, type Spring } from './motion';

interface Edges {
	top: number;
	bottom: number;
}
interface Run {
	animation: Animation;
	spring: Spring;
	top: Motion;
	bottom: Motion;
}

const FRAME = 1 / 120;
const STILL: Motion = { offset: 0, velocity: 0 };
// A box that went further than this moved to another place of the screen, and takes its time.
const FAR = 40;
// What a part draws out of its own box, such as a shadow, is not cut.
const AROUND = -20;

export interface Growing {
	// Before a change that moves the whole box, and right after it.
	hold(): void;
	moved(): void;
	// The next change is there at once.
	still(): void;
	end(): void;
}

// The edge that stays in its place while the height changes: the top in the middle of the screen, the bottom at its end.
export function growing(box: HTMLElement, options: { edge: () => 'top' | 'bottom'; around: () => Iterable<HTMLElement> }): Growing {
	const runs = new Map<HTMLElement, Run>();
	const hangs = (node: HTMLElement) => node !== box && getComputedStyle(node).position === 'absolute';
	let stillUntil = 0;

	const edgesOf = (node: HTMLElement, from: number): Edges => ({ top: from + node.offsetTop, bottom: from + node.offsetTop + node.offsetHeight });
	function read(): Map<HTMLElement, Edges> {
		const inside = [...box.children].filter((node): node is HTMLElement => node instanceof HTMLElement && node.offsetHeight > 0);
		return new Map([
			[box, edgesOf(box, 0)],
			...inside.map((node): [HTMLElement, Edges] => [node, edgesOf(node, box.offsetTop)]),
			...[...options.around()].map((node): [HTMLElement, Edges] => [node, edgesOf(node, 0)])
		]);
	}
	let places = read();

	function change(whole: boolean): void {
		const was = places;
		const now = (places = read());
		const old = was.get(box)!;
		const edges = now.get(box)!;
		if (performance.now() < stillUntil || reducedMotion()) return stop();
		// Where the page put the box meanwhile is not a movement of its own: a window of another size, or a longer title.
		const drift = whole ? 0 : old[options.edge()] - edges[options.edge()];
		const by = { top: old.top - edges.top - drift, bottom: old.bottom - edges.bottom - drift };
		if (Math.abs(by.top) < 0.5 && Math.abs(by.bottom) < 0.5) return;
		const spring = Math.min(Math.abs(by.top), Math.abs(by.bottom)) > FAR ? springs.smooth : springs.snappy;
		for (const [node, place] of now) {
			const before = was.get(node);
			if (!before) {
				// A new part of the box comes with its upper edge.
				if (box.contains(node)) play(node, { top: by.top, bottom: by.top }, spring, true);
				continue;
			}
			const bottom = before.bottom - place.bottom - drift;
			play(node, { top: hangs(node) ? bottom : before.top - place.top - drift, bottom }, spring);
		}
	}

	// A part that is still on its way goes on from the place and the speed of this moment.
	function play(node: HTMLElement, by: Edges, spring: Spring, fresh = false): void {
		const run = runs.get(node);
		const time = Number(run?.animation.currentTime ?? 0) / 1000;
		const start = (edge: 'top' | 'bottom'): Motion => {
			const { offset, velocity } = run ? springAt(run.spring, run[edge].offset, run[edge].velocity, time) : STILL;
			return { offset: offset + by[edge], velocity };
		};
		const top = start('top');
		const bottom = start('bottom');
		run?.animation.cancel();
		if ([top, bottom].every(({ offset, velocity }) => Math.abs(offset) < 0.5 && Math.abs(velocity) < 1) && !fresh) return;
		const length = settleTime(spring);
		const steps = Math.round(length / FRAME);
		const at = (edge: Motion, step: number) => (step === steps ? 0 : springAt(spring, edge.offset, edge.velocity, step * FRAME).offset);
		const frames = Array.from({ length: steps + 1 }, (_, step): Keyframe => {
			const up = at(top, step);
			const down = at(bottom, step);
			if (node === box) return { top: `${(up - 1).toFixed(2)}px`, bottom: `${(-down - 1).toFixed(2)}px` };
			// The new line of a text shows only as far as the lower edge of its part has come.
			return { translate: `0 ${up.toFixed(2)}px`, clipPath: `inset(${AROUND}px ${AROUND}px ${up - down > 0.25 ? (up - down).toFixed(2) : AROUND}px ${AROUND}px)`, ...(fresh ? { opacity: Math.min(1, step / steps * 2) } : {}) };
		});
		if (node === box) box.dataset.growing = '';
		const animation = node.animate(frames, { duration: length * 1000, easing: 'linear', ...(node === box ? { pseudoElement: '::before' } : {}) });
		runs.set(node, { animation, spring, top, bottom });
		const done = () => {
			if (runs.get(node)?.animation !== animation) return;
			runs.delete(node);
			if (node === box) face();
		};
		animation.onfinish = done;
		animation.oncancel = done;
	}

	// The box shows its own face again. Its border does not fade in, as it does when the focus changes.
	function face(): void {
		if (box.dataset.growing === undefined) return;
		box.style.transition = 'none';
		delete box.dataset.growing;
		void getComputedStyle(box).borderTopColor;
		box.style.transition = '';
	}

	function stop(): void {
		const going = [...runs.values()];
		runs.clear();
		for (const { animation } of going) animation.cancel();
		face();
	}

	// It runs after the layout and before the picture.
	const observer = new ResizeObserver(() => change(false));
	observer.observe(box);
	return {
		hold: () => void (places = read()),
		moved: () => change(true),
		still: () => void (stillUntil = performance.now() + 100),
		end() {
			observer.disconnect();
			stop();
		}
	};
}
