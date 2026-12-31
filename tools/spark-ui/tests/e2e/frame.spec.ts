// Wave UI-8.2: the frame of the screens. The head of a screen (title, buttons, tabs) stays in one place, in every screen and
// tab, while only the body scrolls; every scroll area keeps the room of its scroll bar; windows and menus stay below the
// title bar; settings open on General and start each topic at the top. The chat has its own layout and is not part of it.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { go, openApp } from './helpers';
import { screens, visit } from './screens';

interface Box {
	top: number;
	start: number;
}

// The top edge and the start edge (the right edge in Hebrew) of an element, in the window, to a tenth of a point.
async function boxOf(locator: Locator): Promise<Box> {
	return locator.evaluate((element) => {
		const rect = element.getBoundingClientRect();
		const rtl = getComputedStyle(element).direction === 'rtl';
		return { top: Math.round(rect.top * 10) / 10, start: Math.round((rtl ? rect.right : rect.left) * 10) / 10 };
	});
}

const title = (page: Page) => page.locator('main h1:visible').first();
const main = ['library', 'discover', 'downloads', 'agents', 'saved agents', 'mcp servers', 'built-in tools', 'tool behavior', 'server', 'engine activity', 'requests', 'logs'];

test.describe('the head of a screen stays in place', () => {
	test('the title is in the same place in every main screen and every tab, and the tabs do not move between tabs', async ({ page }) => {
		test.setTimeout(90_000);
		await openApp(page, 'models', { level: 'advanced' });
		const where: Record<string, Box> = {};
		const tabs: Record<string, Box> = {};
		for (const name of main) {
			const screen = screens.find((item) => item.name === name)!;
			await visit(page, screen);
			// The page settles: a list that comes later must not move the head.
			await page.waitForTimeout(300);
			where[name] = await boxOf(title(page));
			const list = page.locator('main [role="tablist"]').first();
			if (await list.count()) tabs[name] = await boxOf(list);
		}
		const first = where.library;
		for (const name of main) expect(where[name], name).toEqual(first);
		// The tabs of one screen are in one place in all its tabs.
		const groups = [['library', 'discover', 'downloads'], ['agents', 'saved agents'], ['mcp servers', 'built-in tools', 'tool behavior'], ['engine activity', 'requests', 'logs']];
		for (const [first, ...rest] of groups) for (const name of rest) expect(tabs[name], name).toEqual(tabs[first!]);
	});

	test('the model page puts its title at the same height, behind the back arrow', async ({ page }) => {
		await openApp(page, 'models', { level: 'advanced' });
		const library = await boxOf(title(page));
		await go(page, 'models/qwen3-30b-a3b');
		await expect(page.locator('.mhead h1')).toBeVisible();
		const model = await boxOf(page.locator('.mhead h1'));
		expect(model.top).toBe(library.top);
		// The back arrow starts the line where the other titles start.
		expect((await boxOf(page.locator('.mhead .back-link'))).start).toBe(library.start);
	});

	test('scrolling moves the body only: the title, the tabs and the model head stay', async ({ page }) => {
		await page.setViewportSize({ width: 1400, height: 620 });
		await openApp(page, 'activity/logs', { level: 'advanced' });
		const body = page.locator('.page-scroll');
		// A long list: the stand-in has a short one.
		const tall = (element: Element) => element.append(Object.assign(document.createElement('div'), { style: 'height: 1600px' }));
		await page.locator('.page-scroll > .page-inner').evaluate(tall);
		const before = await boxOf(title(page));
		const tabsBefore = await boxOf(page.locator('main [role="tablist"]'));
		await body.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
		await expect(page.locator('.page')).toHaveAttribute('data-scrolled', '');
		expect(await boxOf(title(page))).toEqual(before);
		expect(await boxOf(page.locator('main [role="tablist"]'))).toEqual(tabsBefore);
		// A new tab starts at the top of its list.
		await go(page, 'activity/requests');
		await expect(page.locator('#activity-tab-requests[aria-selected="true"]')).toBeVisible();
		await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBe(0);

		await go(page, 'models/qwen3-30b-a3b');
		await page.locator('.page-scroll > .page-inner').evaluate(tall);
		const head = await boxOf(page.locator('.mhead'));
		await body.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
		await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
		expect(await boxOf(page.locator('.mhead'))).toEqual(head);

		// A side column stays where it was.
		await go(page, 'server');
		const column = page.locator('.mcol');
		await column.evaluate(tall);
		const side = await boxOf(page.locator('.side-col'));
		await column.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
		await expect.poll(() => column.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
		expect(await boxOf(page.locator('.side-col'))).toEqual(side);
	});

	test('every scroll area keeps the room of its scroll bar, so nothing moves when a bar comes or goes', async ({ page }) => {
		await openApp(page, 'models', { level: 'advanced' });
		await expect(page.locator('.page-top')).toHaveCSS('scrollbar-gutter', 'stable');
		await expect(page.locator('.page-scroll')).toHaveCSS('scrollbar-gutter', 'stable');
		// The head keeps the same room as the body, so their content lines up.
		const [top, scroll] = await Promise.all([boxOf(page.locator('.page-top > .page-inner')), boxOf(page.locator('.page-scroll > .page-inner'))]);
		expect(top.start).toBe(scroll.start);
		await go(page, 'models/qwen3-30b-a3b');
		await expect(page.locator('.page-scroll')).toHaveCSS('scrollbar-gutter', 'stable');
		await go(page, 'server');
		await expect(page.locator('.mcol')).toHaveCSS('scrollbar-gutter', 'stable');
		await expect(page.locator('.side-col')).toHaveCSS('scrollbar-gutter', 'stable');
		await go(page, 'settings/general');
		await expect(page.locator('.spanel')).toHaveCSS('scrollbar-gutter', 'stable');
		await expect(page.locator('.snav')).toHaveCSS('scrollbar-gutter', 'stable');
	});

	test('the agents screen draws its final size at once, so the list does not push anything when it comes', async ({ page }) => {
		await openApp(page, 'agents');
		await expect(page.locator('#agents-panel .acard').first()).toBeVisible();
		const final = await boxOf(page.locator('#agents-panel .section-title').nth(1));
		const titleFinal = await boxOf(title(page));
		// The list comes late, after a new start of the window: the skeleton holds its place.
		await page.route('**/api/connections', async (route) => {
			await new Promise((done) => setTimeout(done, 1200));
			await route.continue();
		});
		await page.reload();
		await expect(page.locator('#agents-panel .acard.skel').first()).toBeVisible();
		expect(await boxOf(title(page))).toEqual(titleFinal);
		expect(await boxOf(page.locator('#agents-panel .section-title').nth(1))).toEqual(final);
		await expect(page.locator('#agents-panel .acard.skel')).toHaveCount(0, { timeout: 5000 });
		expect(await boxOf(page.locator('#agents-panel .section-title').nth(1))).toEqual(final);
	});
});

test.describe('settings', () => {
	test('opens on General, and a link to a topic still opens that topic (notes 21)', async ({ page }) => {
		await openApp(page, 'settings');
		await expect(page.locator('[data-panel="general"]')).toBeVisible();
		await expect(page.locator('.snav-item[aria-current="page"]')).toHaveText('כללי');
		await go(page, 'settings/storage');
		await expect(page.locator('[data-panel="storage"]')).toBeVisible();
	});

	test('a new topic starts at the top, and the head of a topic stays while it scrolls (note 22)', async ({ page }) => {
		await page.setViewportSize({ width: 1400, height: 620 });
		await openApp(page, 'settings/chat', { level: 'developer' });
		const panel = page.locator('.spanel');
		await expect.poll(() => panel.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
		const head = await boxOf(page.locator('.spanel-head h2'));
		await panel.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
		await expect.poll(() => panel.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
		expect(await boxOf(page.locator('.spanel-head h2'))).toEqual(head);
		await page.locator('.snav-item', { hasText: 'מודלים ואחסון' }).click();
		await expect(page.locator('[data-panel="storage"]')).toBeVisible();
		await expect.poll(() => panel.evaluate((element) => element.scrollTop)).toBe(0);
		// Every topic puts its title in the same place.
		const place = await boxOf(page.locator('.spanel-head h2'));
		for (const topic of ['general', 'appearance', 'voice', 'engine', 'privacy', 'keys', 'about']) {
			await go(page, `settings/${topic}`);
			await expect(page.locator(`[data-panel="${topic}"]`)).toBeVisible();
			expect(await boxOf(page.locator('.spanel-head h2')), topic).toEqual(place);
			expect(await boxOf(page.locator('.snav .page-title')), topic).toEqual(await boxOf(page.locator('.snav .page-title')));
		}
	});
});

test.describe('the wizard', () => {
	test('keeps its steps bar in one place from step to step', async ({ page }) => {
		await openApp(page, 'chat', { onboarding: 'new', live: { library: { models: [], revision: 2, catalog_revision: 1 } } });
		const wizard = page.locator('[data-onboarding]');
		await expect(wizard).toBeVisible();
		const steps = page.locator('[data-onboarding] .ob-top');
		const first = await boxOf(steps);
		await page.getByRole('button', { name: 'בוא נתחיל' }).click();
		await expect(wizard).toHaveAttribute('data-step', '2');
		expect(await boxOf(steps)).toEqual(first);
		await page.getByRole('button', { name: 'הבא', exact: true }).click();
		await expect(wizard).toHaveAttribute('data-step', '3');
		expect(await boxOf(steps)).toEqual(first);
	});
});

test.describe('the window frame', () => {
	test('windows open below the title bar, and the window buttons stay clickable', async ({ page }) => {
		await openApp(page, 'server', { level: 'advanced' });
		await page.keyboard.press('Control+k');
		const overlay = page.locator('.overlay');
		await expect(overlay).toBeVisible();
		const bar = await page.locator('.titlebar').boundingBox();
		expect((await overlay.boundingBox())!.y).toBe(bar!.y + bar!.height);
		await page.keyboard.press('Escape');
		await page.getByRole('button', { name: 'יצירת מפתח' }).click();
		const dialog = page.locator('.window-overlay');
		await expect(dialog).toBeVisible();
		expect((await dialog.boundingBox())!.y).toBe(bar!.y + bar!.height);
		// A click on the title bar leaves the window open.
		await page.locator('.titlebar').click({ position: { x: 400, y: 20 } });
		await expect(dialog).toBeVisible();
	});

	test('a menu is opaque, above everything on the page, and never over the title bar', async ({ page }) => {
		await openApp(page, 'models', { level: 'advanced' });
		await page.locator('[data-model]').first().getByRole('button', { name: 'עוד', exact: true }).click();
		const menu = page.getByRole('menu');
		await expect(menu).toBeVisible();
		await expect(menu).toHaveCSS('background-color', 'rgb(255, 255, 255)');
		await expect(menu).toHaveCSS('box-shadow', /rgba/);
		// The layer of the menu is above the page and its sticky parts (the layer of a switch or a head is 1 or 2).
		expect(Number(await menu.evaluate((element) => getComputedStyle(element.parentElement!).zIndex))).toBeGreaterThanOrEqual(90);
		// What is under the middle of the menu is the menu itself.
		const box = (await menu.boundingBox())!;
		expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[role="menu"]') !== null, { x: box.x + box.width / 2, y: box.y + box.height / 2 })).toBe(true);
		const bar = (await page.locator('.titlebar').boundingBox())!;
		expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height);
	});
});
