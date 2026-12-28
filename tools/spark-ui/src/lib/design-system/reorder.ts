// The hand changes the order of a few items in a row or in a column: pinned conversations, tabs. The held item follows the pointer,
// and the others make room for it. The order itself changes once, when the pointer lets go.
import { Mover, reducedMotion, springs } from './motion';

// A press that moves less than this is a click.
const SLACK = 5;
// Close to the end of the area that scrolls, the area moves too.
const NEAR_EDGE = 36;
const EDGE_SPEED = 12;

export interface Reorder {
	// The item that is held, by its place at the start.
	press(event: PointerEvent, item: HTMLElement): void;
	end(): void;
}

interface Options {
	axis: 'x' | 'y';
	// The items that can change places, in their order.
	items: () => HTMLElement[];
	view: () => HTMLElement | null;
	// The pointer let go, and every item still stands where the user sees it: the time to measure.
	onLetGo: (held: HTMLElement, velocity: number) => void;
	// The items are back in the layout: the time to change the order and to let them slide. Null: the order stays.
	onDone: (change: { from: number; to: number } | null) => void;
}

export function reorder({ axis, items, view, onLetGo, onDone }: Options): Reorder {
	let stop: (() => void) | undefined;
	const along = (event: PointerEvent) => (axis === 'x' ? event.clientX : event.clientY);
	const move = (node: HTMLElement, by: number) => (node.style.translate = by ? (axis === 'x' ? `${by.toFixed(2)}px` : `0 ${by.toFixed(2)}px`) : '');

	function press(event: PointerEvent, held: HTMLElement) {
		if (event.button !== 0 || event.pointerType === 'touch') return;
		stop?.();
		const from = along(event);
		const signal = new AbortController();
		const on = <K extends keyof WindowEventMap>(name: K, run: (event: WindowEventMap[K]) => void) => addEventListener(name, run, { capture: true, signal: signal.signal });
		let drag: ReturnType<typeof start> | undefined;

		function start() {
			const all = items();
			const at = all.indexOf(held);
			const scroller = view();
			const scroll = () => (scroller ? (axis === 'x' ? scroller.scrollLeft : scroller.scrollTop) : 0);
			const scrolled = scroll();
			const boxes = all.map((node) => {
				const box = node.getBoundingClientRect();
				return axis === 'x' ? { start: box.left, size: box.width } : { start: box.top, size: box.height };
			});
			const own = boxes[at]!;
			// In Hebrew the first tab is at the right end.
			const way = boxes.length > 1 && boxes[0]!.start > boxes.at(-1)!.start ? -1 : 1;
			const low = Math.min(...boxes.map((box) => box.start)) - own.start;
			const high = Math.max(...boxes.map((box) => box.start + box.size)) - own.start - own.size;
			const gap = boxes.length > 1 ? Math.abs(boxes[1]!.start - boxes[0]!.start) - (way > 0 ? boxes[0]!.size : boxes[1]!.size) : 0;
			let to = at;
			let last = from;
			let frame = 0;
			const mover = new Mover(0, (by) => move(held, by), () => springs.lively, 0.1);
			held.dataset.held = '';
			for (const node of all) if (node !== held) node.dataset.room = '';
			document.documentElement.dataset.dragging = '';

			function place(pointer: number) {
				last = pointer;
				const by = Math.min(high, Math.max(low, pointer - from + scroll() - scrolled));
				mover.follow(by);
				// It takes the place of an item when it covers half of it.
				let next = at;
				boxes.forEach((box, index) => {
					const center = box.start + box.size / 2;
					const covers = index > at === way > 0 ? own.start + by + own.size > center : own.start + by < center;
					if (index !== at && covers) next = index < at ? Math.min(next, index) : Math.max(next, index);
				});
				if (next === to) return;
				to = next;
				all.forEach((node, index) => {
					if (node === held) return;
					const shift = index > at && index <= to ? -1 : index < at && index >= to ? 1 : 0;
					move(node, shift * way * (own.size + gap));
				});
			}

			function edge() {
				frame = requestAnimationFrame(edge);
				if (!scroller) return;
				const box = scroller.getBoundingClientRect();
				const [first, end] = axis === 'x' ? [box.left, box.right] : [box.top, box.bottom];
				const before = scroll();
				const by = last < first + NEAR_EDGE ? -EDGE_SPEED : last > end - NEAR_EDGE ? EDGE_SPEED : 0;
				if (!by) return;
				if (axis === 'x') scroller.scrollLeft += by;
				else scroller.scrollTop += by;
				if (scroll() !== before) place(last);
			}
			frame = requestAnimationFrame(edge);

			function finish(keep: boolean) {
				cancelAnimationFrame(frame);
				const velocity = reducedMotion() ? 0 : mover.velocity;
				mover.stop();
				onLetGo(held, velocity);
				for (const node of all) {
					node.style.translate = '';
					delete node.dataset.room;
				}
				delete held.dataset.held;
				delete document.documentElement.dataset.dragging;
				onDone(keep && to !== at ? { from: at, to } : null);
			}
			return { place, finish };
		}

		stop = () => {
			signal.abort();
			stop = undefined;
			drag?.finish(false);
		};
		const finish = (keep: boolean) => {
			signal.abort();
			stop = undefined;
			if (!drag) return;
			// The click that ends a drag does not open the item.
			const quiet = new AbortController();
			addEventListener('click', (click) => (click.preventDefault(), click.stopPropagation()), { capture: true, signal: quiet.signal });
			setTimeout(() => quiet.abort());
			drag.finish(keep);
		};
		on('pointermove', (next) => {
			if (next.pointerId !== event.pointerId) return;
			if (!drag && Math.abs(along(next) - from) > SLACK) drag = start();
			drag?.place(along(next));
		});
		on('pointerup', (next) => next.pointerId === event.pointerId && finish(true));
		on('pointercancel', () => finish(false));
		on('blur', (next) => next.target === window && finish(false));
		on('dragstart', (next) => next.preventDefault());
		on('keydown', (next) => {
			if (next.key !== 'Escape' || !drag) return;
			next.preventDefault();
			next.stopPropagation();
			finish(false);
		});
	}
	return { press, end: () => stop?.() };
}
