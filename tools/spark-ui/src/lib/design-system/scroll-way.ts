// The way of an area to a place in it, with a spring. The hand of the user comes first: a wheel, a touch, a press, a key, and every
// scroll that is not from here end it at once, and the area stays where it is then.
import { Mover, springs } from './motion';

// Two pixels of a scaled screen are only the rounding of a place.
const ROUNDING = 2;

// `place` is asked again on the way, because the rows that are drawn there can change it. `along` gets the part of the way that is
// left, from 1 to 0, in every step, so something can go with the area. Returns what stops the way.
export function scrollWay(view: HTMLElement, place: () => number, along?: (left: number) => void): () => void {
	const hand = new AbortController();
	const anchor = view.style.overflowAnchor;
	const from = view.scrollTop;
	let last = from;
	const target = () => Math.min(Math.max(0, place()), Math.max(0, view.scrollHeight - view.clientHeight));
	const way = new Mover(
		last,
		(top) => {
			view.scrollTop = top;
			last = view.scrollTop;
			const to = way.target;
			along?.(from === to ? 0 : (top - to) / (from - to));
			if (way.moving) way.target = target();
			else stop();
		},
		() => springs.smooth,
		0.5
	);
	function stop() {
		if (hand.signal.aborted) return;
		hand.abort();
		way.stop();
		view.style.overflowAnchor = anchor;
		if (last !== way.target) along?.(0);
	}
	// The browser would move the area too when rows over it get another height.
	view.style.overflowAnchor = 'none';
	for (const name of ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const) addEventListener(name, stop, { capture: true, passive: true, signal: hand.signal });
	view.addEventListener('scroll', () => Math.abs(view.scrollTop - last) > ROUNDING && stop(), { passive: true, signal: hand.signal });
	way.settle(target());
	return stop;
}
