// The way of an area to a place in it, with a spring. The hand of the user comes first: a wheel, a touch, a press, a key, and every
// scroll that is not from here end it at once, and the area stays where it is then.
import { Mover, springs } from './motion';

// Two pixels of a scaled screen are only the rounding of a place.
const ROUNDING = 2;
// Rows get their true heights a moment after they are drawn, which moves the place. The area stays with it for this time.
const STAY_MS = 400;
// A way has at least this many pictures.
const LEAST_PICTURES = 6;

// `place` is asked again on the way, because the rows that are drawn there can change it. `along` gets the part of the way that is
// left, from 1 to 0, in every step, so something can go with the area. Returns what stops the way.
export function scrollWay(view: HTMLElement, place: () => number, along?: (left: number) => void): () => void {
	const hand = new AbortController();
	const anchor = view.style.overflowAnchor;
	const from = view.scrollTop;
	let last = from;
	let tall = view.scrollHeight;
	let arrived = false;
	let since = 0;
	const target = () => Math.min(Math.max(0, place()), Math.max(0, view.scrollHeight - view.clientHeight));
	const way = new Mover(
		last,
		(top) => {
			view.scrollTop = top;
			last = view.scrollTop;
			tall = view.scrollHeight;
			const to = way.target;
			if (!arrived) along?.(from === to ? 0 : (top - to) / (from - to));
			if (way.moving) way.target = target();
			else if (!arrived) {
				arrived = true;
				requestAnimationFrame(stay);
			}
		},
		() => springs.smooth,
		0.5
	);
	// The first pictures of a way can be slow, as new rows are drawn. The spring follows the clock, so without this it would be there
	// after one of them, and the user would see a jump.
	way.limit = () => Math.max(ROUNDING, Math.abs(from - way.target) / LEAST_PICTURES);
	function stay(now: number) {
		if (hand.signal.aborted) return;
		since ||= now;
		if (now - since > STAY_MS && !way.moving) return stop();
		if (Math.abs(target() - view.scrollTop) > ROUNDING) way.settle(target());
		requestAnimationFrame(stay);
	}
	function stop() {
		if (hand.signal.aborted) return;
		hand.abort();
		way.stop();
		view.style.overflowAnchor = anchor;
		if (!arrived && last !== way.target) along?.(0);
	}
	// The browser would move the area too when rows over it get another height.
	view.style.overflowAnchor = 'none';
	for (const name of ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const) addEventListener(name, stop, { capture: true, passive: true, signal: hand.signal });
	// A list that is shorter for a moment, until its new rows are measured, pulls the area back to its end. That is no hand: the
	// length of the area changed too.
	view.addEventListener('scroll', () => Math.abs(view.scrollTop - last) > ROUNDING && view.scrollHeight === tall && stop(), { passive: true, signal: hand.signal });
	way.settle(target());
	return stop;
}
