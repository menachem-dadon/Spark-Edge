// Wave UI-18, the tidy look: a few sizes of text and of controls, one frame around a group with no frame inside it, and one
// filled button. The rules are checked on every screen, so a new screen keeps them too.
import { expect, test, type Page } from '@playwright/test';
import { textSizes } from '../../src/lib/design-system/tokens';
import { go, openApp } from './helpers';
import { busyEngine, screens, seedConversation, visit } from './screens';

const places = screens.filter((screen) => screen.name !== 'gallery');

// Runs one check in the page on every screen, and gives all that it found with the name of the screen.
async function everywhere<T>(page: Page, theme: 'light' | 'dark', check: (arg: T) => string[], arg: T): Promise<string[]> {
	await openApp(page, 'chat', { level: 'developer', theme, live: busyEngine() });
	const conversation = await seedConversation(page);
	const found: string[] = [];
	for (const screen of places) {
		await visit(page, screen, conversation);
		found.push(...new Set((await page.evaluate(check, arg as never)).map((problem) => `${screen.name}: ${problem}`)));
	}
	return found;
}

test('every text has one of the six sizes', async ({ page }) => {
	test.setTimeout(120_000);
	const found = await everywhere(page, 'light', (sizes: readonly number[]) => {
		const problems: string[] = [];
		const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		while (walker.nextNode()) {
			const part = walker.currentNode.parentElement!;
			// The words of an answer follow the text size that the user chose, and the thinking slider has a look of its own.
			if (!walker.currentNode.textContent?.trim() || !part.checkVisibility() || part.closest('.md, .msg-user, .level, .doc-page, svg, [data-depth]')) continue;
			const size = parseFloat(getComputedStyle(part).fontSize);
			if (!sizes.includes(size)) problems.push(`${part.className || part.tagName} has text of ${size}px`);
		}
		return problems;
	}, textSizes);
	expect(found).toEqual([]);
});

test('buttons and fields have one of the three heights', async ({ page }) => {
	test.setTimeout(120_000);
	const found = await everywhere(page, 'light', () => {
		const problems: string[] = [];
		// 24px is for the tiny buttons inside a line of text or a tab.
		const heights = [24, 28, 34, 40];
		for (const part of document.querySelectorAll<HTMLElement>('.btn, .icon-btn, input.field, select.field, .filter, .chip, .file-opt, .model-chip:not(.model-actions *), .model-actions, .send-btn, .seg:not(.sm) button, .seg-tabs a')) {
			if (!part.checkVisibility()) continue;
			const height = part.offsetHeight;
			if (!heights.includes(height)) problems.push(`${part.className} is ${height}px high`);
		}
		return problems;
	}, null);
	expect(found).toEqual([]);
});

for (const theme of ['light', 'dark'] as const) {
	test(`no frame stands inside a frame, ${theme} theme`, async ({ page }) => {
		test.setTimeout(120_000);
		const found = await everywhere(page, theme, () => {
			const problems: string[] = [];
			const seen = (color: string) => !/^rgba\(.*, 0\)$/.test(color);
			const framed = (part: Element) => {
				const style = getComputedStyle(part);
				return ['Top', 'Bottom', 'Left', 'Right'].every((side) => style[`border${side}Width` as 'borderTopWidth'] !== '0px' && seen(style[`border${side}Color` as 'borderTopColor']));
			};
			const groups = '.card, .sgroup, .acard, .srv, .table-card, .chart-card, .metrics, .pcard, .mcard, .model-list > *';
			for (const part of document.querySelectorAll(groups)) {
				for (const child of part.querySelectorAll('*')) {
					// A frame inside a group says one of two things: here you write or choose, or this is the chosen one.
					if (child.closest('svg') || child.matches('input, textarea, .field, .switch *, .sw, [aria-pressed="true"], [aria-checked="true"], .pick, [role="slider"], .range-wrap *, .level *, .drop, .stages .st')) continue;
					if (child.checkVisibility() && framed(child)) problems.push(`${child.className || child.tagName} in ${part.className}`);
				}
			}
			return problems;
		}, null);
		expect(found).toEqual([]);
	});
}

test('a page has one filled button at most, and a card has a quiet one', async ({ page }) => {
	test.setTimeout(120_000);
	const found = await everywhere(page, 'dark', () => {
		const probe = document.createElement('i');
		probe.style.background = 'var(--strong)';
		document.body.append(probe);
		const strong = getComputedStyle(probe).backgroundColor;
		probe.remove();
		const filled = [...document.querySelectorAll<HTMLElement>('main .btn')].filter((button) => button.checkVisibility() && getComputedStyle(button).backgroundColor === strong);
		return filled.length > 1 ? [`${filled.length} filled buttons: ${filled.map((button) => button.textContent?.trim()).join(', ')}`] : [];
	}, null);
	expect(found).toEqual([]);

	// The button of a card takes the accent color when the pointer comes to the card.
	await go(page, 'agents');
	const card = page.locator('.acard', { has: page.locator('.btn-primary') }).first();
	const button = card.locator('.btn-primary');
	const quiet = await button.evaluate((el) => getComputedStyle(el).backgroundColor);
	await card.hover({ position: { x: 12, y: 12 } });
	await expect.poll(() => button.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(quiet);
});

test('the models of a group share one frame: round at its ends, with thin lines between', async ({ page }) => {
	await openApp(page, 'models', { level: 'developer' });
	const rows = page.locator('.model-list .mrow');
	await expect(rows.first()).toBeVisible();
	const shape = await rows.evaluateAll((all) =>
		all.map((row) => {
			const style = getComputedStyle(row);
			const alone = (near: Element | null) => !near?.matches('.mrow');
			return { first: alone(row.previousElementSibling), last: alone(row.nextElementSibling), top: style.borderTopLeftRadius !== '0px', bottom: style.borderBottomLeftRadius !== '0px', under: style.borderBottomWidth !== '0px' };
		})
	);
	expect(shape.length).toBeGreaterThan(1);
	for (const row of shape) expect(row).toEqual({ first: row.first, last: row.last, top: row.first, bottom: row.last, under: row.last });
});

test('corners are smooth, and round things stay round', async ({ page }) => {
	await openApp(page, 'models', { level: 'developer' });
	const corner = (selector: string) => page.locator(selector).first().evaluate((el) => [getComputedStyle(el).getPropertyValue('corner-shape'), getComputedStyle(el).borderTopLeftRadius]);
	const smooth = await page.evaluate(() => CSS.supports('corner-shape', 'squircle'));
	test.skip(!smooth, 'This Edge does not know the smooth corner.');
	expect((await corner('.btn'))[0]).toMatch(/squircle|superellipse\(2\)/);
	expect((await corner('.btn'))[1]).toBe('13px');
	expect((await corner('.filter'))[0]).toMatch(/round|superellipse\(1\)/);
});

test('with the high contrast of Windows every button and menu still has an edge', async ({ page }) => {
	await page.emulateMedia({ forcedColors: 'active' });
	await openApp(page, 'models', { level: 'developer' });
	const edge = (selector: string) => page.locator(selector).first().evaluate((el) => [getComputedStyle(el).borderTopWidth, getComputedStyle(el).borderTopStyle, getComputedStyle(el).borderTopColor]);
	for (const selector of ['.btn', '.filter']) {
		const [width, style, color] = await edge(selector);
		expect([selector, width, style]).toEqual([selector, '1px', 'solid']);
		expect(color).not.toMatch(/^rgba\(.*, 0\)$/);
	}
	await page.locator('.mrow .icon-btn').last().click();
	const [width, , color] = await edge('.menu, .ctx');
	expect(width).toBe('1px');
	expect(color).not.toMatch(/^rgba\(.*, 0\)$/);
});

// The switch is larger in this wave. Its thumb must still be under the hand that drags it, from end to end.
test('the thumb of a switch goes as far as the hand', async ({ page }) => {
	await openApp(page, 'settings/voice');
	const part = page.locator('[data-panel="voice"] .switch').first();
	await part.scrollIntoViewIfNeeded();
	const thumb = part.locator('.thumb');
	const input = part.locator('input');
	if (await input.isChecked()) await input.uncheck();
	// The way of the thumb, from the style of the switch itself: the room inside the track, without the thumb and its two gaps.
	const way = await thumb.evaluate((el) => {
		const [style, track] = [getComputedStyle(el), el.parentElement!];
		return track.clientWidth - parseFloat(style.width) - 2 * parseFloat(style.insetInlineStart);
	});
	const box = (await part.boundingBox())!;
	const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
	const on = await part.evaluate((el) => (getComputedStyle(el).direction === 'rtl' ? -1 : 1));
	await page.mouse.move(x, y);
	await page.mouse.down();
	const at: number[] = [];
	for (const share of [0.25, 0.5, 0.75]) {
		await page.mouse.move(x + on * way * share, y);
		at.push(Number(await thumb.evaluate((el) => (el as HTMLElement).style.getPropertyValue('--at'))));
	}
	await page.mouse.move(x, y);
	await page.mouse.up();
	expect(at.map((value) => Math.round(value * 100))).toEqual([25, 50, 75]);
	await expect(input).not.toBeChecked();
});
