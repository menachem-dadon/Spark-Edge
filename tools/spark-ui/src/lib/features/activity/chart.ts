// The geometry of the line chart and of the small line in a card. Time goes from right to left in Hebrew.

export interface Frame {
	width: number;
	height: number;
	top: number;
	bottom: number;
	// Where the plot starts and ends, counted from the side where the time starts.
	start: number;
	end: number;
}

export const frameOf = (width: number): Frame => ({ width: Math.max(280, Math.round(width)), height: 170, top: 12, bottom: 24, start: 40, end: Math.max(280, Math.round(width)) - 48 });

// The top of the axis: 1, 2, 2.5 or 5 times a power of ten.
export function niceMax(value: number): number {
	if (!(value > 0)) return 1;
	const power = 10 ** Math.floor(Math.log10(value));
	const rest = value / power;
	return (rest <= 1 ? 1 : rest <= 2 ? 2 : rest <= 2.5 ? 2.5 : rest <= 5 ? 5 : 10) * power;
}

export interface Scale {
	max: number;
	// The distance of a point from the side where the time starts.
	along: (index: number) => number;
	// Where it is on the screen, which is mirrored in Hebrew.
	x: (index: number) => number;
	y: (value: number) => number;
}

export function scaleOf(values: readonly (number | null)[], frame: Frame, rtl: boolean): Scale {
	const max = niceMax(Math.max(0, ...values.map((value) => value ?? 0)) * 1.08);
	const along = (index: number) => frame.start + (index / Math.max(1, values.length - 1)) * (frame.end - frame.start);
	return {
		max,
		along,
		x: (index) => (rtl ? frame.width - along(index) : along(index)),
		y: (value) => frame.top + (1 - value / max) * (frame.height - frame.top - frame.bottom)
	};
}

// The line and the area under it. A missing value breaks both, so a gap stays a gap.
export function paths(values: readonly (number | null)[], scale: Scale): { line: string; area: string; alone: number[] } {
	let line = '';
	let area = '';
	const alone: number[] = [];
	let run: number[] = [];
	const at = (index: number) => `${scale.x(index).toFixed(1)} ${scale.y(values[index] ?? 0).toFixed(1)}`;
	const flush = () => {
		const [first] = run;
		const last = run.at(-1);
		if (first === undefined || last === undefined) return;
		if (run.length === 1) alone.push(first);
		const points = run.map(at);
		line += `M${points.join(' L')} `;
		area += `M${scale.x(first).toFixed(1)} ${scale.y(0)} L${points.join(' L')} L${scale.x(last).toFixed(1)} ${scale.y(0)}Z `;
		run = [];
	};
	values.forEach((value, index) => {
		if (value === null) flush();
		else run.push(index);
	});
	flush();
	return { line, area, alone };
}

// The point nearest to the pointer. "across" is the distance from the side where the time starts.
export function nearest(across: number, frame: Frame, count: number): number {
	return Math.min(count - 1, Math.max(0, Math.round(((across - frame.start) / (frame.end - frame.start)) * (count - 1))));
}

// The small line of a card: no axis, only the shape.
export function sparkPoints(values: readonly number[], width: number, height: number, rtl: boolean): { x: number; y: number }[] {
	const low = Math.min(...values);
	const span = Math.max(...values) - low || 1;
	return values.map((value, index) => {
		const along = 4 + (index / Math.max(1, values.length - 1)) * (width - 8);
		return { x: rtl ? width - along : along, y: 4 + (1 - (value - low) / span) * (height - 8) };
	});
}
