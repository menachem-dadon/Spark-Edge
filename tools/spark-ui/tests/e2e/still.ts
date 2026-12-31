// Nothing on the screen moves: remembers where every element is, and says later which ones are in another place.
import { expect, type Locator, type Page } from '@playwright/test';

interface Watched extends Window {
	stillPlaces?: Map<Element, DOMRect>;
	stillShift?: { value: number; parts: Element[] }[];
}

// What floats over the page may go from one place to the next.
const FLOATS = '[popover], .float-bar';

// The browser's own measure of jumps (layout shift), also right after a press. It counts from here on. "but" leaves out what is
// meant to change.
export async function watchShifts(page: Page, but = ''): Promise<void> {
	await page.evaluate((not) => {
		const watched = window as Watched;
		if (watched.stillShift) return void (watched.stillShift.length = 0);
		const found: { value: number; parts: Element[] }[] = (watched.stillShift = []);
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries() as (PerformanceEntry & { value: number; sources?: { node?: Node }[] })[]) {
				const parts = (entry.sources ?? []).map(({ node }) => (node instanceof Element ? node : node?.parentElement)).filter((node): node is Element => !!node && !node.closest(not));
				// A part that is gone has no name here, and its neighbors would be named if they moved.
				if (parts.length) found.push({ value: entry.value, parts });
			}
		}).observe({ type: 'layout-shift' });
	}, but ? `${FLOATS}, ${but}` : FLOATS);
}

export const shifts = (page: Page) =>
	page.evaluate(() => {
		const names = (parts: Element[]) => parts.map((node) => `${node.tagName.toLowerCase()}.${node.getAttribute('class') ?? ''} "${(node.textContent ?? '').trim().slice(0, 30)}"`);
		return ((window as Watched).stillShift ?? []).map(({ value, parts }) => ({ value, what: names(parts).join(', ') }));
	});

// Remembers the place of every element that shows. "but" leaves out what is meant to change, such as the thumb of a switch.
export async function remember(page: Page): Promise<void> {
	await page.evaluate(() => {
		(window as Watched).stillPlaces = new Map([...document.querySelectorAll('body *')].filter((node) => !(node instanceof SVGElement && node.tagName !== 'svg') && node.checkVisibility({ visibilityProperty: true })).map((node) => [node, node.getBoundingClientRect()]));
	});
}

// The elements that are in another place or have another size now, in words.
export function moved(page: Page, but = ''): Promise<string[]> {
	return page.evaluate(([floats, but]) => {
		const out: string[] = [];
		for (const [node, was] of (window as Watched).stillPlaces ?? []) {
			if (!node.isConnected || !node.checkVisibility({ visibilityProperty: true }) || node.closest(floats!) || (but && node.closest(but))) continue;
			const now = node.getBoundingClientRect();
			const by = (['left', 'top', 'width', 'height'] as const).filter((side) => Math.abs(now[side] - was[side]) > 0.5);
			if (by.length) out.push(`${node.tagName.toLowerCase()}.${node.getAttribute('class') ?? ''} "${(node.textContent ?? '').trim().slice(0, 30)}" ${by.map((side) => `${side} ${was[side].toFixed(1)} > ${now[side].toFixed(1)}`).join(', ')}`);
		}
		return out;
	}, [FLOATS, but]);
}

export async function expectStill(page: Page, but = ''): Promise<void> {
	expect(await moved(page, but)).toEqual([]);
}

export const helpTip = (page: Page) => page.locator('.tip.help');

// Rests the pointer on a "?" and reads what floats up.
export async function ask(sign: Locator): Promise<string> {
	const page = sign.page();
	const words = (await sign.getAttribute('data-tip')) ?? '';
	await sign.hover();
	await expect(helpTip(page)).toBeVisible();
	await expect(helpTip(page)).toContainText(words.split('\n')[0]!);
	return words;
}

export async function leave(page: Page): Promise<void> {
	await page.mouse.move(2, 2);
	await expect(helpTip(page)).toBeHidden();
}
