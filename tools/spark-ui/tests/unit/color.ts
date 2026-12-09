// WCAG contrast for the token colors: #RRGGBB and rgba(r, g, b, a). A see-through color is first laid over its background.

export interface Rgba {
	r: number;
	g: number;
	b: number;
	a: number;
}

export function parseColor(value: string): Rgba {
	const hex = /^#([0-9a-f]{6})$/i.exec(value.trim());
	if (hex?.[1]) {
		const n = parseInt(hex[1], 16);
		return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 };
	}
	const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(value.trim());
	if (rgba) return { r: Number(rgba[1]), g: Number(rgba[2]), b: Number(rgba[3]), a: rgba[4] === undefined ? 1 : Number(rgba[4]) };
	throw new Error(`Unknown color format: ${value}`);
}

export function over(top: Rgba, bottom: Rgba): Rgba {
	const mix = (t: number, b: number) => t * top.a + b * (1 - top.a);
	return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a: 1 };
}

function channel(value: number): number {
	const c = value / 255;
	return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function luminance(color: Rgba): number {
	return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

export function contrast(foreground: Rgba, background: Rgba): number {
	const solidBack = background.a < 1 ? over(background, { r: 255, g: 255, b: 255, a: 1 }) : background;
	const solidFore = foreground.a < 1 ? over(foreground, solidBack) : foreground;
	const [hi, lo] = [luminance(solidFore), luminance(solidBack)].sort((x, y) => y - x) as [number, number];
	return (hi + 0.05) / (lo + 0.05);
}
