// A part in the middle of a long column opens, closes or gets another height: the thinking of an answer, a page that loaded. The
// layout changes once. Then the part shows up to an edge that moves from its old place to the new one, and what is under it goes
// with that edge. What is out of sight does not count, so a part of many screens opens as calmly as a short one.
import { FADE_MS, reducedMotion, rise, settleTime, springAt, springs, type Spring } from './motion';

const FRAME = 1 / 120;
// The column that scrolls marks itself with this, and hears from here that its content changed, before anything is measured.
export const COLUMN = '[data-column]';
export const COLUMN_CHANGE = 'spark:column';
// A card with a border around the part marks itself with this. While it moves, a layer behind its parts draws it (base.css).
const CARD = '[data-card]';

// What ends the movement of a part.
const runs = new WeakMap<HTMLElement, () => void>();
const shifts = new WeakMap<HTMLElement, number>();

const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

// What still goes to its place in a column does not make the column longer meanwhile.
function shifting(column: HTMLElement): () => void {
	shifts.set(column, (shifts.get(column) ?? 0) + 1);
	column.dataset.shifting = '';
	return () => {
		const left = (shifts.get(column) ?? 1) - 1;
		shifts.set(column, left);
		if (!left) delete column.dataset.shifting;
	};
}

// The list went to another place of the column at once, and its messages come there as pictures from where they were: "by" is how
// far under its place each one starts. The browser moves pictures also while the page is busy, as it is when an answer begins.
const comes = new WeakMap<HTMLElement, () => void>();
export function bring(column: HTMLElement, parts: Iterable<{ node: HTMLElement; by: number; fades?: boolean }>, spring: Spring): void {
	comes.get(column)?.();
	const going = [...parts].map(({ node, by, fades = false }) => rise(node, by, spring, fades)).filter((animation) => animation !== undefined);
	const last = going.at(-1);
	if (!last) return;
	const done = shifting(column);
	const end = () => {
		if (comes.get(column) !== end) return;
		comes.delete(column);
		for (const animation of going) animation.cancel();
		done();
	};
	comes.set(column, end);
	last.onfinish = last.oncancel = end;
}

// Everything above the part and under it, from its own neighbors up to those of the message.
function around(part: HTMLElement, column: HTMLElement) {
	const above: HTMLElement[] = [];
	const below: HTMLElement[] = [];
	for (let at = part; at !== column && at.parentElement; at = at.parentElement) {
		const nodes = [...at.parentElement.children].filter((node): node is HTMLElement => node instanceof HTMLElement);
		const index = nodes.indexOf(at);
		above.push(...nodes.slice(0, index).reverse());
		below.push(...nodes.slice(index + 1));
	}
	const shows = (node: HTMLElement) => node.offsetHeight > 0;
	return { above: above.filter(shows), below: below.filter(shows) };
}

// Call it before the change and its answer after it, when the page is changed already. A part that closes has "hidden" after it.
export function stretch(part: HTMLElement): (spring?: Spring) => void {
	const column = part.closest<HTMLElement>(COLUMN);
	const view = column?.parentElement;
	if (!column || !view) return () => undefined;
	const old = part.getBoundingClientRect();
	const wasOpen = old.height > 0;
	const card = part.closest<HTMLElement>(CARD);
	const oldCard = card?.offsetHeight ?? 0;
	const { above, below } = around(part, column);
	const oldTops = new Map([...above, ...below].map((node) => [node, node.getBoundingClientRect().top]));
	// A part that is still on its way ends it now, before the change, and goes on from the places that were seen.
	runs.get(part)?.();
	const under = below[0];
	const oldGap = wasOpen && under && part.offsetHeight > 0 ? Math.max(0, under.getBoundingClientRect().top - part.getBoundingClientRect().bottom) : 0;
	return (spring) => {
		column.dispatchEvent(new CustomEvent(COLUMN_CHANGE));
		const closes = part.hidden;
		if (reducedMotion()) {
			if (!closes && !wasOpen) part.animate([{ opacity: 0 }, { opacity: 1 }], FADE_MS);
			return;
		}
		if (closes && !wasOpen) return;
		if (closes) {
			// It stays in sight until its edge arrives, without a place in the layout.
			part.hidden = false;
			part.style.cssText += `; position: absolute; width: ${old.width}px`;
		}
		const now = part.getBoundingClientRect();
		const window = view.getBoundingClientRect();
		const shiftOf = (node: HTMLElement | undefined) => (node && oldTops.has(node) ? oldTops.get(node)! - node.getBoundingClientRect().top : 0);
		const next = around(part, column);
		const first = next.below[0];
		const reset = () => {
			if (!closes) return;
			part.hidden = true;
			part.style.position = part.style.width = '';
		};
		// The page moved with the part, as when a long thinking folds by itself. Over most of a screen it is another picture.
		let lift = shiftOf(next.above[0]);
		const another = Math.abs(lift) > window.height * 0.8;
		if (another) lift = 0;
		// The edge: the place of what comes under the part, or the lower end of the part.
		const newEdge = first ? first.getBoundingClientRect().top : now.bottom;
		const oldEdge = first && oldTops.has(first) ? oldTops.get(first)! : old.bottom;
		if (Math.max(oldEdge, newEdge) < window.top || Math.min(old.top || now.top, now.top) > window.bottom) return reset();
		const from = between(oldEdge, window.top, window.bottom);
		const to = between(newEdge, window.top, window.bottom);
		const gap = closes ? oldGap : Math.max(0, newEdge - now.bottom);
		const used = spring ?? (closes ? springs.snappy : springs.smooth);
		const time = settleTime(used);
		const steps = Math.round(time / FRAME);
		const frames = (look: (left: number) => Keyframe) => Array.from({ length: steps + 1 }, (_, step) => look(step === steps ? 0 : springAt(used, 1, 0, step * FRAME).offset));
		const options = { duration: time * 1000, easing: 'linear' };
		const px = (value: number) => `${value.toFixed(2)}px`;
		const parts: Animation[] = [];
		// The lower corners of a part that ends its card are round, as those of the card.
		const rounded = card && !next.below.some((node) => card.contains(node)) ? ` round 0 0 ${getComputedStyle(part).borderBottomLeftRadius} ${getComputedStyle(part).borderBottomRightRadius}` : '';
		const side = rounded ? '0px' : '-20px';
		// The words of a part that closes stay where they were read.
		const stays = closes && another ? old.top - now.top : 0;
		parts.push(
			part.animate(
				frames((left) => {
					const move = stays + lift * left;
					const edge = to + (from - to) * left - gap;
					const bottom = now.top + move + now.height - edge;
					return { translate: `0 ${px(move)}`, clipPath: `inset(${stays < 0 ? px(-stays) : '-20px'} ${side} ${bottom > 0.25 ? px(bottom) : side} ${side}${rounded})` };
				}),
				options
			)
		);
		const near = (node: HTMLElement, by: number) => {
			const { top, bottom } = node.getBoundingClientRect();
			return bottom > window.top - Math.abs(by) && top < window.bottom + Math.abs(by);
		};
		for (const node of next.below) if (near(node, from - to)) parts.push(node.animate(frames((left) => ({ translate: `0 ${px(to - newEdge + (from - to) * left)}` })), options));
		if (card) {
			card.dataset.stretching = '';
			const grew = oldCard - card.offsetHeight;
			parts.push(card.animate(frames((left) => ({ top: px(lift * left - 1), bottom: px(-(Math.abs(grew) < 0.5 ? lift : to - newEdge + (from - to) * left) - 1) })), { ...options, pseudoElement: '::before' }));
		}
		if (another) for (const node of next.above) if (near(node, 0)) parts.push(node.animate([{ opacity: 0 }, { opacity: 1 }], FADE_MS));
		if (Math.abs(lift) > 0.5) for (const node of next.above) if (near(node, lift)) parts.push(node.animate(frames((left) => ({ translate: `0 ${px(lift * left)}` })), options));
		const done = shifting(column);
		let ended = false;
		const end = () => {
			if (ended) return;
			ended = true;
			runs.delete(part);
			reset();
			for (const animation of parts) animation.cancel();
			if (card) delete card.dataset.stretching;
			done();
		};
		runs.set(part, end);
		parts[0]!.onfinish = parts[0]!.oncancel = end;
	};
}
