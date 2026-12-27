import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLUMN_CHANGE, stretch } from '$lib/design-system/column';
import { growing } from '$lib/design-system/growing';
import { holdPlace, Mover, pop, rise, springs, swap, takePlace, yieldPlace } from '$lib/design-system/motion';

interface Played {
	node: HTMLElement;
	keys: Keyframe[];
	options: KeyframeAnimationOptions;
	animation: { cancel(): void; onfinish?: (() => void) | null; oncancel?: (() => void) | null; currentTime: number };
}
let played: Played[] = [];

// A part with a place in the page that a test sets: [top, height].
type Place = [top: number, height: number];
function part(name: string, place: Place, parent?: HTMLElement): HTMLElement & { place: Place } {
	const node = Object.assign(document.createElement('div'), { place, id: name });
	const top = () => (node.hidden ? 0 : node.place[0]);
	const height = () => (node.hidden ? 0 : node.place[1]);
	Object.defineProperties(node, { offsetTop: { get: top }, offsetHeight: { get: height } });
	node.getBoundingClientRect = () => ({ top: top(), bottom: top() + height(), height: height(), width: 500, left: 0, right: 500 }) as DOMRect;
	node.animate = ((keys: Keyframe[], options: KeyframeAnimationOptions | number) => {
		const animation: Played['animation'] = { currentTime: 0, cancel: () => animation.oncancel?.() };
		played.push({ node, keys, options: typeof options === 'number' ? { duration: options } : options, animation });
		return animation;
	}) as unknown as HTMLElement['animate'];
	(parent ?? document.body).append(node);
	return node;
}
const of = (node: HTMLElement) => played.filter((item) => item.node === node);
const offsets = (item: Played) => item.keys.map((key) => parseFloat(String(key.translate).split(' ')[1]!));

beforeEach(() => {
	played = [];
	document.body.replaceChildren();
	document.documentElement.className = '';
});
afterEach(() => vi.unstubAllGlobals());

describe('a part of the column that opens or closes', () => {
	function column() {
		const view = part('view', [0, 600]);
		const list = part('list', [0, 600], view);
		list.dataset.column = '';
		const button = part('button', [100, 30], list);
		const body = part('body', [140, 200], list);
		const text = part('text', [140, 40], list);
		return { list, button, body, text };
	}

	it('opens to an edge that goes down, and what is under it goes with the edge', () => {
		const { list, button, body, text } = column();
		body.hidden = true;
		const heard = vi.fn();
		list.addEventListener(COLUMN_CHANGE, heard);
		const play = stretch(body);
		body.hidden = false;
		text.place = [350, 40];
		play();
		expect(heard).toHaveBeenCalledOnce();
		expect(of(button)).toEqual([]);
		const way = offsets(of(text)[0]!);
		expect(way[0]).toBeCloseTo(-210);
		expect(way.at(-1)).toBe(0);
		expect(way.every((value, index) => index === 0 || value >= way[index - 1]! - 0.01)).toBe(true);
		// Nothing of the body shows at first, and all of it at the end.
		expect(of(body)[0]!.keys[0]!.clipPath).toBe('inset(-20px -20px 210.00px -20px)');
		expect(of(body)[0]!.keys.at(-1)!.clipPath).toBe('inset(-20px -20px -20px -20px)');
		expect(list.dataset.shifting).toBe('');
		of(body)[0]!.animation.onfinish!();
		expect(list.dataset.shifting).toBeUndefined();
	});

	it('closes in sight and out of the layout, and is hidden at the end', () => {
		const { body, text } = column();
		text.place = [350, 40];
		const play = stretch(body);
		body.hidden = true;
		text.place = [140, 40];
		play();
		expect(body.hidden).toBe(false);
		expect(body.style.position).toBe('absolute');
		expect(offsets(of(text)[0]!)[0]).toBeCloseTo(210);
		of(body)[0]!.animation.onfinish!();
		expect(body.hidden).toBe(true);
		expect(body.style.position).toBe('');
	});

	it('that is pressed again on its way stays open', () => {
		const { body, text } = column();
		text.place = [350, 40];
		const close = stretch(body);
		body.hidden = true;
		text.place = [140, 40];
		close();
		const open = stretch(body);
		// The page changes only after the first way ended.
		expect(body.hidden).toBe(true);
		body.hidden = false;
		text.place = [350, 40];
		open();
		expect(body.hidden).toBe(false);
		expect(body.style.position).toBe('');
		of(body)[1]!.animation.onfinish!();
		expect(body.hidden).toBe(false);
	});

	it('that is out of sight changes at once', () => {
		const { body, text } = column();
		body.place = [900, 200];
		text.place = [1110, 40];
		const play = stretch(body);
		body.hidden = true;
		text.place = [900, 40];
		play();
		expect(played).toEqual([]);
		expect(body.hidden).toBe(true);
	});

	it('only fades with less motion', () => {
		document.documentElement.className = 'reduce-motion';
		const { body, text } = column();
		body.hidden = true;
		const play = stretch(body);
		body.hidden = false;
		text.place = [350, 40];
		play();
		expect(of(text)).toEqual([]);
		expect(of(body)).toHaveLength(1);
		expect(of(body)[0]!.keys).toEqual([{ opacity: 0 }, { opacity: 1 }]);
	});
});

describe('a box that changes its height', () => {
	let look = () => {};
	beforeEach(() => vi.stubGlobal('ResizeObserver', class { constructor(change: () => void) { look = change; } observe() {} disconnect() {} }));

	function composer(edge: 'top' | 'bottom') {
		const box = part('box', [400, 100]);
		const text = part('text', [10, 40], box);
		const row = part('row', [50, 40], box);
		const hint = part('hint', [510, 20]);
		return { box, text, row, hint, height: growing(box, { edge: () => edge, around: () => [hint] }) };
	}

	it('at the bottom of the screen its upper edge goes up, and its lower row stays', () => {
		const { box, text, row, hint } = composer('bottom');
		box.place = [376, 124];
		text.place = [10, 64];
		row.place = [74, 40];
		look();
		expect(of(row)).toEqual([]);
		expect(of(hint)).toEqual([]);
		expect(offsets(of(text)[0]!)[0]).toBeCloseTo(24);
		const face = of(box)[0]!;
		expect(face.options.pseudoElement).toBe('::before');
		expect(face.keys[0]).toMatchObject({ top: '23.00px', bottom: '-1.00px' });
		expect(box.dataset.growing).toBe('');
		face.animation.onfinish!();
		expect(box.dataset.growing).toBeUndefined();
	});

	it('in the middle of the screen its lower edge goes down, and what is under it goes along', () => {
		const { box, text, row, hint } = composer('top');
		box.place = [400, 124];
		text.place = [10, 64];
		row.place = [74, 40];
		hint.place = [534, 20];
		look();
		expect(offsets(of(row)[0]!)[0]).toBeCloseTo(-24);
		expect(offsets(of(hint)[0]!)[0]).toBeCloseTo(-24);
		// The new line shows only as far as the edge came.
		expect(of(text)[0]!.keys[0]!.clipPath).toBe('inset(-20px -20px 24.00px -20px)');
	});

	it('does not move when only its place in the page changed, or when it was told to stay still', () => {
		const { box, height } = composer('bottom');
		box.place = [300, 100];
		look();
		expect(played).toEqual([]);
		height.still();
		box.place = [276, 124];
		look();
		expect(played).toEqual([]);
	});

	it('goes on from where it is when another change comes', () => {
		const { box, text } = composer('bottom');
		const grow = (by: number) => {
			box.place = [400 - by, 100 + by];
			text.place = [10, 40 + by];
			look();
		};
		grow(24);
		of(text)[0]!.animation.currentTime = 80;
		const passed = offsets(of(text)[0]!)[Math.round(0.08 * 120)]!;
		grow(48);
		const start = offsets(of(text).at(-1)!)[0]!;
		expect(Math.abs(start - (passed + 24))).toBeLessThan(2);
	});
});

describe('small motions', () => {
	it('a question rises to its place, and with less motion only fades', () => {
		const question = part('question', [100, 40]);
		rise(question, 300, springs.smooth);
		expect(offsets(of(question)[0]!)[0]).toBe(300);
		expect(offsets(of(question)[0]!).at(-1)).toBe(0);
		document.documentElement.className = 'reduce-motion';
		rise(question, 300, springs.smooth);
		expect(of(question)[1]!.keys).toEqual([{ opacity: 0 }, { opacity: 1 }]);
		rise(question, 300, springs.smooth, false);
		expect(of(question)).toHaveLength(2);
	});

	it.each([['an icon', swap], ['the end button', pop]] as const)('%s leaves faster than it comes', (_, motion) => {
		const node = part('icon', [0, 16]);
		const come = motion(node)({ direction: 'in' });
		const leave = motion(node)({ direction: 'out' });
		expect(leave.duration!).toBeLessThan(come.duration!);
		expect(come.easing!(0)).toBeCloseTo(0);
		expect(come.easing!(1)).toBe(1);
		expect(come.css!(1)).toContain('opacity: 1');
	});

	it('what gives its place stays where it was, and gets it back when it returns', () => {
		const title = part('title', [120, 200]);
		holdPlace([title]);
		title.place = [0, 0];
		yieldPlace(title);
		expect(title.style.top).toBe('120px');
		expect(title.style.height).toBe('200px');
		expect(title.style.position).toBe('absolute');
		takePlace(title);
		expect(title.getAttribute('style') ?? '').toBe('');
	});

	it('a way has a longest step, and goes on when its start moves', () => {
		let frame: FrameRequestCallback = () => {};
		vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => ((frame = run), 1));
		vi.stubGlobal('cancelAnimationFrame', () => {});
		const seen: number[] = [];
		const mover = new Mover(0, (value) => void seen.push(value), () => springs.smooth, 0.3);
		mover.limit = () => 7;
		mover.settle(200);
		for (let now = 0; now < 1500; now += 1000 / 60) frame(now);
		const steps = seen.map((value, index) => value - (seen[index - 1] ?? 0));
		expect(Math.max(...steps)).toBeLessThanOrEqual(7.001);
		expect(seen.at(-1)).toBe(200);
		mover.settle(260);
		mover.shift(50);
		expect(mover.target).toBe(310);
		mover.stop();
	});

	it('a way with a gap takes every second frame of a fast screen, and arrives at the same time', () => {
		let frame: FrameRequestCallback = () => {};
		vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => ((frame = run), 1));
		vi.stubGlobal('cancelAnimationFrame', () => {});
		const run = (gap: number) => {
			const seen: number[] = [];
			const mover = new Mover(0, (value) => void seen.push(value), () => springs.smooth, 0.3);
			mover.gap = () => gap;
			mover.settle(100);
			const at: number[] = [];
			for (let now = 1000; now < 1300; now += 1000 / 120) {
				frame(now);
				at.push(seen.at(-1) ?? 0);
			}
			mover.stop();
			return { count: seen.length, place: at.at(-1)! };
		};
		const [every, second] = [run(0), run(12)];
		expect(second.count).toBe(Math.ceil(every.count / 2));
		expect(second.place).toBeCloseTo(every.place, -1);
	});
});
