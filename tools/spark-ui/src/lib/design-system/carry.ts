// What the user pressed goes with them: its mark and its name leave their place in a list, and land in the head of the page that
// opens. On the way back they land in the list again. Each part is a picture over both screens that moves by itself, so a page that
// is busy does not hold it back. A press in the middle turns it around from where it is, with the speed that it has.
import { reducedMotion, settleTime, springAt, springs, type Spring } from './motion';

export type Parts = Record<string, HTMLElement | null | undefined>;

interface Spot {
	// The start edge and the middle of the part, in the window, and its size: of the letters, or of the picture.
	x: number;
	y: number;
	size: number;
}
interface Going extends Spot {
	speed: Spot;
}
interface Flight {
	target: HTMLElement;
	picture: HTMLElement;
	animation: Animation;
	from: Going;
	to: Spot;
	spring: Spring;
}

const FRAME = 1 / 120;
// The other screen comes at once. A way that starts later than this has no part that goes with it.
const FRESH_MS = 1500;
const still: Spot = { x: 0, y: 0, size: 0 };
const flights = new Map<string, Flight>();
let left: { id: string; parts: Map<string, Going>; words: Map<string, string>; at: number } | null = null;
let watching: AbortController | null = null;

const rtl = () => document.documentElement.dir === 'rtl';
const wordsOf = (node: HTMLElement) => node.textContent?.trim() ?? '';
const letters = (node: HTMLElement) => parseFloat(getComputedStyle(node).fontSize);

function spotOf(node: HTMLElement): Spot {
	const box = node.getBoundingClientRect();
	return { x: rtl() ? box.right : box.left, y: box.top + box.height / 2, size: wordsOf(node) ? letters(node) : box.width };
}

// Where a part is now, also in the middle of its way.
function now({ animation, from, to, spring }: Flight): Going {
	const seconds = Number(animation.currentTime ?? 0) / 1000;
	const at = (key: keyof Spot) => springAt(spring, from[key] - to[key], from.speed[key], seconds);
	const [x, y, size] = [at('x'), at('y'), at('size')];
	return { x: to.x + x.offset, y: to.y + y.offset, size: to.size + size.offset, speed: { x: x.velocity, y: y.velocity, size: size.velocity } };
}

function land(name: string): void {
	const flight = flights.get(name);
	if (!flight) return;
	flights.delete(name);
	flight.animation.cancel();
	flight.picture.remove();
	flight.target.style.removeProperty('opacity');
	if (flights.size) return;
	watching?.abort();
	watching = null;
}

// Every part is in its place at once: the page moved under the pictures, or another screen comes.
export function landAll(): void {
	for (const name of [...flights.keys()]) land(name);
}

// Call it before the way to the other screen, with the parts of the one that is left.
export function leave(id: string, parts: Parts): void {
	left = { id, parts: new Map(), words: new Map(), at: performance.now() };
	for (const [name, node] of Object.entries(parts)) {
		if (!node?.checkVisibility() || !inSight(node)) continue;
		const flight = flights.get(name);
		left.parts.set(name, flight?.target === node ? now(flight) : { ...spotOf(node), speed: still });
		left.words.set(name, wordsOf(node));
	}
}

// Some of it shows in every area that scrolls it.
function inSight(node: HTMLElement): boolean {
	const box = node.getBoundingClientRect();
	if (!box.width || box.bottom <= 0 || box.top >= innerHeight) return false;
	for (let up = node.parentElement; up; up = up.parentElement) {
		if (getComputedStyle(up).overflowY === 'visible') continue;
		const area = up.getBoundingClientRect();
		if (box.bottom <= area.top || box.top >= area.bottom) return false;
	}
	return true;
}

// A name on two lines, or another name, cannot go as one picture.
const oneLine = (node: HTMLElement) => !wordsOf(node) || node.getBoundingClientRect().height < letters(node) * 2;

// It is there already, such as after a way that turned around before it began.
const at = (from: Going, to: Spot) => (['x', 'y', 'size'] as const).every((key) => Math.abs(from[key] - to[key]) < 1 && Math.abs(from.speed[key]) < 1);

// Call it when the parts of the new screen are there. False: nothing goes with the user, so the screen comes in as any other.
export function arrive(id: string, parts: Parts, spring: Spring = springs.smooth): boolean {
	const came = left;
	left = null;
	landAll();
	if (!came || came.id !== id || performance.now() - came.at > FRESH_MS || reducedMotion()) return false;
	for (const [name, target] of Object.entries(parts)) {
		const from = came.parts.get(name);
		if (!from || !target || wordsOf(target) !== came.words.get(name) || !oneLine(target) || !inSight(target) || at(from, spotOf(target))) continue;
		fly(name, target, from, spring);
	}
	if (!flights.size) return false;
	// The scroll that brought the list to its place is over by the next frame, and what comes then is of the user.
	const { signal } = (watching = new AbortController());
	for (const type of ['wheel', 'resize']) addEventListener(type, landAll, { capture: true, passive: true, signal });
	requestAnimationFrame(() => !signal.aborted && addEventListener('scroll', landAll, { capture: true, passive: true, signal }));
	return true;
}

function fly(name: string, target: HTMLElement, from: Going, spring: Spring): void {
	const to = spotOf(target);
	const box = target.getBoundingClientRect();
	const look = getComputedStyle(target);
	const picture = target.cloneNode(true) as HTMLElement;
	picture.setAttribute('aria-hidden', 'true');
	picture.dataset.carried = name;
	Object.assign(picture.style, {
		position: 'fixed',
		zIndex: '60',
		top: `${box.top}px`,
		// A little wider, so a rounded width does not break the line.
		width: `${Math.ceil(box.width) + 1}px`,
		height: `${box.height}px`,
		margin: '0',
		pointerEvents: 'none',
		whiteSpace: 'nowrap',
		font: look.font,
		letterSpacing: look.letterSpacing,
		color: look.color,
		transformOrigin: rtl() ? '100% 50%' : '0 50%',
		...(rtl() ? { right: `${document.documentElement.clientWidth - box.right}px` } : { left: `${box.left}px` })
	});
	(document.querySelector('.app') ?? document.body).append(picture);
	const time = settleTime(spring);
	const steps = Math.round(time / FRAME);
	const offset = (key: keyof Spot, seconds: number) => springAt(spring, from[key] - to[key], from.speed[key], seconds).offset;
	const frames = Array.from({ length: steps + 1 }, (_, step) => {
		if (step === steps) return { transform: 'none' };
		const seconds = step * FRAME;
		return { transform: `translate(${offset('x', seconds).toFixed(2)}px, ${offset('y', seconds).toFixed(2)}px) scale(${(1 + offset('size', seconds) / to.size).toFixed(4)})` };
	});
	const animation = picture.animate(frames, { duration: time * 1000, easing: 'linear' });
	target.style.opacity = '0';
	flights.set(name, { target, picture, animation, from, to, spring });
	animation.onfinish = () => land(name);
}
