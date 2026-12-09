import { describe, expect, it } from 'vitest';
import { cssName, foundations, palettes, textPairs, themes, tokensToCss, uiPairs, type ColorRole, type Theme } from '$lib/design-system/tokens';
import { contrast, over, parseColor } from './color';

// A see-through background sits on one of these. The check uses the worst of them.
const bases: ColorRole[] = ['bg', 'layer', 'surface'];

function ratio(theme: Theme, fore: ColorRole, back: ColorRole): number {
	const palette = palettes[theme];
	const back0 = parseColor(palette[back]);
	if (back0.a === 1) return contrast(parseColor(palette[fore]), back0);
	return Math.min(...bases.map((base) => contrast(parseColor(palette[fore]), over(back0, parseColor(palette[base])))));
}

describe('design tokens', () => {
	it('gives both themes the same color roles', () => {
		expect(Object.keys(palettes.dark).sort()).toEqual(Object.keys(palettes.light).sort());
	});

	it('writes every role as a CSS variable for each theme', () => {
		const css = tokensToCss();
		for (const theme of themes) expect(css).toContain(`[data-theme="${theme}"]`);
		for (const role of Object.keys(palettes.light)) expect(css).toContain(`${cssName(role)}:`);
		for (const key of Object.keys(foundations)) expect(css).toContain(`${cssName(key)}:`);
	});

	it('names variables in kebab case, with digits split off', () => {
		expect(cssName('surface2')).toBe('--surface-2');
		expect(cssName('onAccent')).toBe('--on-accent');
		expect(cssName('fsCaption')).toBe('--fs-caption');
	});

	for (const theme of themes) {
		it.each(textPairs)(`${theme}: text %s on %s reaches 4.5:1`, (fore, back) => {
			expect(ratio(theme, fore, back)).toBeGreaterThanOrEqual(4.5);
		});
		it.each(uiPairs)(`${theme}: control %s on %s reaches 3:1`, (fore, back) => {
			expect(ratio(theme, fore, back)).toBeGreaterThanOrEqual(3);
		});
		it(`${theme}: the fixed list-field arrow reaches 3:1 on the field`, () => {
			expect(contrast(parseColor('#7C8594'), parseColor(palettes[theme].surface))).toBeGreaterThanOrEqual(3);
		});
	}

	it('keeps the window close button readable on hover', () => {
		expect(contrast(parseColor(foundations.onCaptionClose), parseColor(foundations.captionClose))).toBeGreaterThanOrEqual(4.5);
	});
});
