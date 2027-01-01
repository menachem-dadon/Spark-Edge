// Style comparison with the approved prototype (docs/ui-prototype/index.html): the same element in the prototype
// page and in the app, read with getComputedStyle and compared property by property.
import type { BrowserContext, Page } from '@playwright/test';

// Values that look the same but are written differently.
export function normalize(name: string, value: string | undefined, direction: string | undefined): string {
	if (name === 'text-align' && (value === 'start' || value === 'end')) return (value === 'start') === (direction === 'ltr') ? 'left' : 'right';
	// Column widths depend on the content. The count and the fixed first column must match.
	if (name === 'grid-template-columns') {
		const tracks = (value ?? '').split(/\s+/);
		return `${tracks.length} columns, first ${tracks[0]}`;
	}
	return value ?? '';
}

// An element in the prototype page, and the same element in the app.
export interface FrameCase {
	name: string;
	// The element in the prototype page, and the same element in the app.
	theirs: string;
	ours: string;
	props: string[];
	pseudo?: '::before';
}

export async function readFrame(page: Page, selector: string, props: string[], pseudo?: string): Promise<Record<string, string>> {
	return page.locator(selector).first().evaluate((el, { props, pseudo }) => {
		const style = getComputedStyle(el, pseudo);
		const values = Object.fromEntries(props.map((name) => [name, style.getPropertyValue(name).trim()]));
		// The scroll areas of the chat go on under the list of conversations (wave UI-14). The room of the list is not their padding.
		const under = parseFloat(style.getPropertyValue('--list-now')) || 0;
		if (under && !pseudo && values['padding-inline-start']) values['padding-inline-start'] = `${parseFloat(values['padding-inline-start']) - under}px`;
		return values;
	}, { props, pseudo });
}

export function compareFrame(items: FrameCase[], theirs: Record<string, string>[], ours: Record<string, string>[]): string[] {
	return items.flatMap((item, i) =>
		item.props
			.filter((name) => normalize(name, theirs[i]?.[name], 'rtl') !== normalize(name, ours[i]?.[name], 'rtl'))
			.map((name) => `${item.name} ${name}: prototype "${theirs[i]?.[name]}", app "${ours[i]?.[name]}"`)
	);
}

// The chat of the prototype has the room of a scroll bar beside the space at its end. The app takes the bar out of that space, so its
// parts are wider by one bar. With this style the two are measured alike.
export const plainRoom = ':root { --bar: 0px !important; }';

// Opens the prototype in a new tab, in the given theme, with animations stopped so the values are final.
export async function openPrototype(context: BrowserContext, theme: 'light' | 'dark'): Promise<Page> {
	const prototype = await context.newPage();
	await prototype.goto('/prototype/');
	await prototype.evaluate((value) => {
		document.documentElement.dataset.theme = value;
		const style = document.createElement('style');
		style.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }';
		document.head.append(style);
		document.querySelectorAll<HTMLElement>('.onboard').forEach((el) => (el.hidden = true));
	}, theme);
	// 600 ms after it loads, the prototype restarts its chat demo, which shows the chat screen. Wait for it before moving.
	await prototype.waitForTimeout(800);
	return prototype;
}
