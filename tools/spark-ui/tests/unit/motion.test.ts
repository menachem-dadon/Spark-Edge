import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shake } from '$lib/design-system/frame';
import { glide, Mover, overshoot, settleTime, springAt, springCurve, springDefaults, springDuration, springs, tuneSpring, type Spring } from '$lib/design-system/motion';
import { foundations, tokensToCss } from '$lib/design-system/tokens';

// The spring as small steps of physics, to check the exact solution against.
function simulate({ stiffness, damping }: Spring, offset: number, velocity: number, seconds: number) {
	const step = 1 / 200_000;
	for (let time = 0; time < seconds - step / 2; time += step) {
		velocity += (-stiffness * offset - damping * velocity) * step;
		offset += velocity * step;
	}
	return { offset, velocity };
}

// A clock whose frames the test gives by hand.
let frames: Map<number, FrameRequestCallback>;
let clock = 0;
let nextFrame = 1;
function frame(milliseconds: number) {
	clock += milliseconds;
	const due = [...frames.values()];
	frames.clear();
	for (const run of due) run(clock);
}

beforeEach(() => {
	frames = new Map();
	clock = 1000;
	vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => (frames.set(nextFrame, run), nextFrame++));
	vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	document.documentElement.className = '';
	document.documentElement.removeAttribute('style');
	Object.assign(springs, structuredClone(springDefaults));
});

describe('springs', () => {
	it.each([
		['snappy', springDefaults.snappy],
		['smooth', springDefaults.smooth],
		['lively', springDefaults.lively],
		['the thumb', springDefaults.thumb],
		['critical', { stiffness: 100, damping: 20 }],
		['over the critical one', { stiffness: 100, damping: 40 }]
	] as const)('%s is where physics puts it, with a speed at the start', (_name, spring) => {
		for (const seconds of [0.01, 0.08, 0.3]) {
			const [exact, steps] = [springAt(spring, 1, -6, seconds), simulate(spring, 1, -6, seconds)];
			expect(exact.offset).toBeCloseTo(steps.offset, 3);
			expect(exact.velocity).toBeCloseTo(steps.velocity, 1);
		}
	});

	it('one long step gives the same place as many short ones, so a slow frame changes nothing', () => {
		let state = { offset: 1, velocity: 3 };
		for (const part of [0.004, 0.03, 0.001, 0.065]) state = springAt(springDefaults.lively, state.offset, state.velocity, part);
		const once = springAt(springDefaults.lively, 1, 3, 0.1);
		expect(state.offset).toBeCloseTo(once.offset, 9);
		expect(state.velocity).toBeCloseTo(once.velocity, 9);
	});

	it('only the lively one swings, and each takes the time of the plan', () => {
		expect(overshoot(springDefaults.snappy)).toBeLessThan(0.005);
		expect(overshoot(springDefaults.smooth)).toBeLessThan(0.005);
		expect(overshoot(springDefaults.lively)).toBeGreaterThan(0.04);
		expect(overshoot(springDefaults.lively)).toBeLessThan(0.08);
		expect(settleTime(springDefaults.snappy)).toBeGreaterThan(0.25);
		expect(settleTime(springDefaults.snappy)).toBeLessThan(0.4);
		for (const spring of [springDefaults.smooth, springDefaults.lively]) {
			expect(settleTime(spring)).toBeGreaterThan(0.4);
			expect(settleTime(spring)).toBeLessThan(0.56);
		}
	});

	it('the CSS curves are the same springs, in the tokens too', () => {
		for (const name of ['snappy', 'smooth', 'lively'] as const) {
			const spring = springDefaults[name];
			const points = springCurve(spring).slice('linear('.length, -1).split(', ').map(Number);
			expect(points[0]).toBe(0);
			expect(points.at(-1)).toBe(1);
			const seconds = parseFloat(springDuration(spring)) / 1000;
			points.slice(0, -1).forEach((point, index) => expect(point).toBeCloseTo(1 - springAt(spring, 1, 0, (index / (points.length - 1)) * seconds).offset, 2));
		}
		expect(foundations.springSmooth).toBe(springCurve(springDefaults.smooth));
		expect(tokensToCss()).toContain(`--spring-lively: ${springCurve(springDefaults.lively)}`);
		expect(tokensToCss()).toContain(`--m-snappy: ${springDuration(springDefaults.snappy)}`);
	});

	it('another feel changes the code and the CSS together', () => {
		tuneSpring('lively', { stiffness: 200, damping: 12 });
		expect(springs.lively).toEqual({ stiffness: 200, damping: 12 });
		expect(document.documentElement.style.getPropertyValue('--spring-lively')).toBe(springCurve({ stiffness: 200, damping: 12 }));
		expect(document.documentElement.style.getPropertyValue('--m-lively')).toBe(springDuration({ stiffness: 200, damping: 12 }));
		expect(springDefaults.lively).toEqual({ stiffness: 320, damping: 24 });
	});
});

describe('the thumb of a slider', () => {
	// What the slider did in every frame of a 120 Hz screen until wave UI-14.
	function before(count: number) {
		let [place, speed] = [0, 0];
		return Array.from({ length: count }, () => {
			speed = (speed + (1 - place) * 0.16) * 0.68;
			place += speed;
			return place;
		});
	}
	// Where the thumb is after each time, when the frames come with these gaps.
	function run(gaps: () => number, until: number) {
		const seen: { time: number; place: number }[] = [];
		const mover = new Mover(0, () => {}, () => springDefaults.thumb);
		mover.settle(1);
		frame(8);
		const start = clock;
		while (clock - start < until) {
			frame(gaps());
			seen.push({ time: clock - start, place: mover.value });
		}
		mover.stop();
		return { seen };
	}

	it('feels as it did on a 120 Hz screen', () => {
		const old = before(40);
		// The same way, 4 thousandths of a second later: so every second one of the half frames.
		const { seen } = run(() => 1000 / 240, 330);
		expect(Math.max(...seen.map((entry) => entry.place))).toBeCloseTo(Math.max(...old), 2);
		old.slice(0, 35).forEach((place, index) => expect(Math.abs(seen[2 * index]!.place - place)).toBeLessThan(0.015));
	});

	it('is in the same place at 60, 120 and 144 frames a second, and with frames that come late', () => {
		const late = [8, 33, 8, 50, 16, 8];
		let turn = 0;
		for (const gaps of [() => 1000 / 60, () => 1000 / 120, () => 1000 / 144, () => late[turn++ % late.length]!]) {
			// The first frame moves at once, so the way began one frame of a 120 Hz screen before it.
			for (const { time, place } of run(gaps, 400).seen) expect(Math.abs(place - 1 - springAt(springDefaults.thumb, -1, 0, time / 1000 + 1 / 120).offset)).toBeLessThan(0.001);
		}
	});

	it('follows the hand at the same speed on every screen', () => {
		const places = [60, 120, 240].map((rate) => {
			const mover = new Mover(0, () => {}, () => springDefaults.thumb);
			mover.follow(1);
			frame(8);
			for (let index = 0; index < rate / 20; index++) frame(1000 / rate);
			mover.stop();
			return mover.value;
		});
		expect(places[0]).toBeCloseTo(places[1]!, 6);
		expect(places[2]).toBeCloseTo(places[1]!, 6);
		const one = new Mover(0, () => {}, () => springDefaults.thumb);
		one.follow(1);
		frame(8);
		expect(one.value).toBeCloseTo(0.45, 2);
	});

	it('keeps the speed of the hand when it lets go, and turns around from where it is', () => {
		const thrown = new Mover(0, () => {}, () => springDefaults.thumb);
		for (let step = 1; step <= 6; step++) {
			thrown.follow(step / 10);
			frame(1000 / 120);
		}
		const speed = thrown.velocity;
		expect(speed).toBeGreaterThan(1);
		const place = thrown.value;
		thrown.settle(place);
		frame(1000 / 120);
		expect(thrown.value).toBeGreaterThan(place);
		// Another target on the way: no jump, and the speed goes on.
		const [here, quick] = [thrown.value, thrown.velocity];
		thrown.settle(0);
		expect([thrown.value, thrown.velocity]).toEqual([here, quick]);
		for (let step = 0; step < 80; step++) frame(1000 / 120);
		expect(thrown.value).toBe(0);
		expect(frames.size).toBe(0);
	});

	it('is there at once with less motion', () => {
		document.documentElement.className = 'reduce-motion';
		const drawn: number[] = [];
		const mover = new Mover(0, (value) => drawn.push(value), () => springDefaults.thumb);
		mover.settle(1);
		expect(drawn).toEqual([1]);
		expect(frames.size).toBe(0);
	});
});

describe('less motion', () => {
	const animated = () => {
		const node = document.createElement('div');
		const animate = vi.fn((..._args: unknown[]) => ({ cancel() {}, currentTime: 0 }));
		node.animate = animate as unknown as HTMLElement['animate'];
		document.body.append(node);
		return { node, animate };
	};

	it('a form shakes, and with the setting of the app it only dims for a tenth of a second', () => {
		const { node, animate } = animated();
		shake(node);
		expect(JSON.stringify(animate.mock.lastCall![0])).toContain('scale');
		document.documentElement.className = 'reduce-motion';
		shake(node);
		expect(animate.mock.lastCall![0]).toEqual([{ opacity: 0.6 }, { opacity: 1 }]);
		expect(animate.mock.lastCall![1]).toEqual({ duration: 100 });
	});

	it('a panel that opens or closes fades, and what it moves is there at once', () => {
		document.documentElement.className = 'reduce-motion';
		const [panel, text] = [animated(), animated()];
		vi.spyOn(text.node, 'getBoundingClientRect').mockReturnValueOnce({ left: 0, right: 0 } as DOMRect).mockReturnValue({ left: 90, right: 90 } as DOMRect);
		vi.stubGlobal('DOMMatrixReadOnly', class { m41 = 0; });
		const play = glide([panel.node, text.node]);
		panel.node.setAttribute('data-away', 'end');
		play(springDefaults.snappy);
		expect(text.animate).not.toHaveBeenCalled();
		const [keys, options] = panel.animate.mock.lastCall as unknown as [Keyframe[], KeyframeAnimationOptions];
		expect(keys.map((key) => key.opacity)).toEqual([1, 0]);
		expect(new Set(keys.map((key) => key.transform)).size).toBe(1);
		expect(options.duration).toBe(100);
	});
});
