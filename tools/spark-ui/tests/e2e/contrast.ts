// The contrast of every text on the screen, with see-through backgrounds laid over what is below them. axe skips
// those ("incomplete"), so this check covers the color pairs it cannot. WCAG 1.4.3: 4.5:1, or 3:1 for large text.
import type { Page } from '@playwright/test';
import { rest } from './helpers';

export async function lowContrast(page: Page): Promise<string[]> {
	await rest(page);
	return page.evaluate(() => {
		type Rgba = [number, number, number, number];
		const parse = (value: string): Rgba | null => {
			const match = /rgba?\(([^)]+)\)/.exec(value);
			if (!match?.[1]) return null;
			const parts = match[1].split(/[\s,/]+/).filter(Boolean).map(Number);
			return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
		};
		const over = (top: Rgba, below: Rgba): Rgba => {
			const alpha = top[3] + below[3] * (1 - top[3]);
			if (alpha === 0) return [0, 0, 0, 0];
			const mix = (index: 0 | 1 | 2) => (top[index] * top[3] + below[index] * below[3] * (1 - top[3])) / alpha;
			return [mix(0), mix(1), mix(2), alpha];
		};
		const luminance = (color: Rgba) => {
			const channel = (value: number) => {
				const c = value / 255;
				return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
			};
			return 0.2126 * channel(color[0]) + 0.7152 * channel(color[1]) + 0.0722 * channel(color[2]);
		};
		const ratio = (a: Rgba, b: Rgba) => {
			const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
			return (high + 0.05) / (low + 0.05);
		};
		const page = parse(getComputedStyle(document.documentElement).backgroundColor) ?? [255, 255, 255, 1];
		// The background under an element: its own and its parents' colors, laid from the page up.
		const backgroundOf = (element: Element): Rgba | 'image' => {
			const layers: Rgba[] = [];
			for (let node: Element | null = element; node; node = node.parentElement) {
				const style = getComputedStyle(node);
				if (style.backgroundImage !== 'none') return 'image';
				const color = parse(style.backgroundColor);
				if (color && color[3] > 0) {
					layers.push(color);
					if (color[3] >= 1) break;
				}
			}
			let result: Rgba = page[3] >= 1 ? page : over(page, [255, 255, 255, 1]);
			for (const layer of layers.reverse()) result = over(layer, result);
			return result;
		};
		const opacityOf = (element: Element) => {
			let value = 1;
			for (let node: Element | null = element; node; node = node.parentElement) value *= Number(getComputedStyle(node).opacity);
			return value;
		};
		const problems: string[] = [];
		const seen = new Set<string>();
		const check = (element: HTMLElement, foreground: Rgba, label: string) => {
			// A control that is off needs no contrast (WCAG 1.4.3, inactive parts).
			if (element.closest('[disabled], [aria-disabled="true"], [inert]')) return;
			const background = backgroundOf(element);
			if (background === 'image') return;
			const opacity = opacityOf(element);
			const text = over([foreground[0], foreground[1], foreground[2], foreground[3] * opacity], background);
			const style = getComputedStyle(element);
			const size = parseFloat(style.fontSize);
			const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
			const need = large ? 3 : 4.5;
			const value = ratio(text, background);
			if (value + 0.005 >= need) return;
			const name = `${element.tagName.toLowerCase()}${element.className && typeof element.className === 'string' ? '.' + element.className.trim().split(/\s+/).filter((c) => !c.startsWith('svelte-')).join('.') : ''}`;
			const key = `${name} ${label} ${value.toFixed(2)}`;
			if (seen.has(key)) return;
			seen.add(key);
			problems.push(`${key}:1 (needs ${need}) "${(element.textContent ?? '').trim().slice(0, 40)}"`);
		};
		for (const element of document.querySelectorAll<HTMLElement>('body *')) {
			if (element.closest('svg, [hidden], .sr-only')) continue;
			const own = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '');
			const placeholder = (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) && element.placeholder !== '' && element.value === '';
			if (!own && !placeholder) continue;
			const box = element.getBoundingClientRect();
			if (box.width < 1 || box.height < 1) continue;
			const style = getComputedStyle(element);
			if (style.visibility !== 'visible' || style.clip === 'rect(0px, 0px, 0px, 0px)') continue;
			if (own) check(element, parse(style.color) ?? [0, 0, 0, 1], 'text');
			if (placeholder) check(element, parse(getComputedStyle(element, '::placeholder').color) ?? [0, 0, 0, 1], 'placeholder');
		}
		return problems;
	});
}
