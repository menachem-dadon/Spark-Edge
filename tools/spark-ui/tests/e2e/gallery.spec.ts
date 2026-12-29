import { expect, test, type Page } from '@playwright/test';
import { axe, frame, go, openApp, openGallery, type Level } from './helpers';

test.describe('accessibility (axe, WCAG 2.2 AA)', () => {
	for (const level of ['basic', 'advanced', 'developer'] as Level[]) {
		for (const theme of ['light', 'dark'] as const) {
			test(`the gallery at the ${level} level, ${theme} page`, async ({ page }) => {
				await openGallery(page, { level, theme });
				expect(await axe(page)).toEqual([]);
			});
		}
	}

	test('with a window open', async ({ page }) => {
		await openGallery(page);
		await frame(page, 'dialog', 'dark-en').getByRole('button', { name: 'Open dialog' }).click();
		await expect(page.getByRole('dialog', { name: 'Connect Claude Code' })).toBeVisible();
		expect(await axe(page)).toEqual([]);
	});

	test('with an action menu and a picker open, and a toast shown', async ({ page }) => {
		await openGallery(page);
		await frame(page, 'toast', 'light-en').getByRole('button', { name: 'Toast with undo' }).click();
		await frame(page, 'menus', 'dark-he').getByRole('button', { name: 'פעולות על השיחה' }).click();
		await expect(page.getByRole('menu')).toBeVisible();
		expect(await axe(page)).toEqual([]);
		await page.keyboard.press('Escape');
		await frame(page, 'menus', 'light-en').getByRole('button', { name: 'Advanced' }).click();
		await expect(page.getByRole('dialog', { name: 'Choose the detail level' })).toBeVisible();
		expect(await axe(page)).toEqual([]);
	});
});

test.describe('moving in the gallery', () => {
	const top = (page: Page) => page.locator('.content > .page > .page-scroll').evaluate((node) => Math.round(node.scrollTop));

	test('the wheel scrolls the whole gallery, and the head with its links stays', async ({ page }) => {
		await openGallery(page, { level: 'developer' });
		const title = page.getByRole('heading', { level: 1 });
		const place = await title.boundingBox();
		await page.mouse.move(700, 600);
		await page.mouse.wheel(0, 500);
		await expect.poll(() => top(page)).toBe(500);
		await page.mouse.wheel(0, 100_000);
		await expect(page.locator('#tokens [data-frame]').last()).toBeInViewport();
		expect(await title.boundingBox()).toEqual(place);

		// A link of the head goes to its section, and the wheel goes on from there to the top.
		await page.getByRole('navigation', { name: 'רכיבים' }).getByRole('link', { name: 'תנועה: הקפיצים' }).click();
		await expect(page.locator('#motion-title')).toBeInViewport({ ratio: 1 });
		expect(await title.boundingBox()).toEqual(place);
		await page.mouse.move(700, 600);
		await page.mouse.wheel(0, -100_000);
		await expect.poll(() => top(page)).toBe(0);
	});

	for (const way of ['the arrow', 'the keyboard'] as const) {
		test(`${way} goes back to the screen before the gallery`, async ({ page }) => {
			await openApp(page, 'settings/appearance', { level: 'developer' });
			await go(page, 'gallery');
			const back = page.locator('.content > .page > .page-top').getByRole('link', { name: 'חזרה' });
			await expect(back).toHaveAttribute('href', '#/settings/appearance');
			if (way === 'the arrow') await back.click();
			else await page.keyboard.press('Alt+ArrowRight');
			await expect(page).toHaveURL(/#\/settings\/appearance$/);
		});
	}

	test('the gallery and the recycle bin do not lead back to each other', async ({ page }) => {
		await openApp(page, 'models', { level: 'developer' });
		await go(page, 'chat/bin');
		await expect(page.locator('main a[data-back]')).toHaveAttribute('href', '#/models');
		await go(page, 'gallery');
		await expect(page.locator('#motion')).toBeAttached();
		await page.locator('.content > .page > .page-top').getByRole('link', { name: 'חזרה' }).click();
		await expect(page).toHaveURL(/#\/chat\/bin$/);
		await expect(page.locator('main a[data-back]')).toHaveAttribute('href', '#/models');
	});
});

test.describe('levels', () => {
	test('content above the chosen level is not in the page at all', async ({ page }) => {
		await openGallery(page, { level: 'basic' });
		const rows = frame(page, 'rows', 'light-en');
		await expect(rows.getByText('Tabs for open conversations')).toHaveCount(0);
		await expect(rows.getByText('Custom style (CSS)')).toHaveCount(0);
		await page.getByRole('group', { name: 'רמת פירוט' }).getByRole('button', { name: 'מתקדם' }).click();
		await expect(rows.getByText('Tabs for open conversations')).toBeVisible();
		await expect(rows.getByText('Custom style (CSS)')).toHaveCount(0);
		await page.getByRole('group', { name: 'רמת פירוט' }).getByRole('button', { name: 'מפתח' }).click();
		await expect(rows.getByText('Custom style (CSS)')).toBeVisible();
		// The choice stays after a reload.
		await page.reload();
		await expect(frame(page, 'rows', 'light-en').getByText('Custom style (CSS)')).toBeVisible();
	});
});

test.describe('language and direction', () => {
	test('switching the language saves it in Spark Edge and flips the page', async ({ page }) => {
		await openGallery(page);
		await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
		await page.getByRole('group', { name: 'שפה' }).getByRole('button', { name: 'English' }).click();
		await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
		await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
		await expect(page.locator('h1:visible')).toHaveText('Component gallery');
		await expect.poll(async () => (await (await page.request.get('/api/test/state')).json()).locale).toBe('en');
		// Frames keep their own language and direction.
		await expect(frame(page, 'buttons', 'light-he')).toHaveAttribute('dir', 'rtl');
	});

	test('a language set in another window wins over the stored one', async ({ page }) => {
		await openGallery(page, { locale: 'en' });
		await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
	});

	test('the language still saves after another window changed the settings', async ({ page }) => {
		await openGallery(page);
		await page.request.post('/api/test/bump');
		await page.getByRole('group', { name: 'שפה' }).getByRole('button', { name: 'English' }).click();
		await expect.poll(async () => (await (await page.request.get('/api/test/state')).json()).locale).toBe('en');
		await expect(page.getByRole('status').filter({ hasText: 'did not save' })).toHaveCount(0);
	});

	test('arrows that point forward mirror in right-to-left frames only', async ({ page }) => {
		await openGallery(page);
		const transform = (id: 'light-he' | 'light-en') =>
			frame(page, 'buttons', id)
				.locator('.link-btn svg')
				.evaluate((el) => getComputedStyle(el).transform);
		expect(await transform('light-he')).toBe('matrix(-1, 0, 0, 1, 0, 0)');
		expect(await transform('light-en')).toBe('none');
	});
});

test.describe('keyboard', () => {
	test('the action menu opens with Enter, moves with arrows and returns focus on Escape', async ({ page }) => {
		await openGallery(page);
		const trigger = frame(page, 'menus', 'light-en').getByRole('button', { name: 'Conversation actions' });
		await trigger.focus();
		await page.keyboard.press('Enter');
		await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(page.getByRole('menuitem', { name: 'Pin' })).toBeFocused();
		await page.keyboard.press('End');
		await expect(page.getByRole('menuitem', { name: 'Move to recycle bin' })).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('menu')).toHaveCount(0);
		await expect(trigger).toBeFocused();
	});

	test('choosing a menu item runs it and closes the menu', async ({ page }) => {
		await openGallery(page);
		const area = frame(page, 'menus', 'light-he');
		await area.getByRole('button', { name: 'פעולות על השיחה' }).focus();
		await page.keyboard.press('Enter');
		// The menu takes the keys from the next frame on, and this page is slow to draw.
		await expect(page.getByRole('menuitem', { name: 'שינוי שם' })).toBeFocused();
		await page.keyboard.press('ArrowDown');
		await page.keyboard.press('Enter');
		await expect(area.getByText('נבחר: הצמדה')).toBeVisible();
		await expect(page.getByRole('menu')).toHaveCount(0);
	});

	test('Shift+F10 opens the right-click menu on the focused area', async ({ page }) => {
		await openGallery(page);
		await frame(page, 'menus', 'light-en').locator('.target').focus();
		await page.keyboard.press('Shift+F10');
		await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('menu')).toHaveCount(0);
	});

	test('a right click opens the menu at the pointer', async ({ page }) => {
		await openGallery(page);
		const target = frame(page, 'menus', 'light-he').locator('.target');
		await target.click({ button: 'right' });
		const menu = page.getByRole('menu');
		await expect(menu).toBeVisible();
		await page.keyboard.press('Escape');
	});

	test('a window focuses its first field, keeps focus inside, and closes with Escape', async ({ page }) => {
		await openGallery(page);
		const opener = frame(page, 'dialog', 'light-he').getByRole('button', { name: 'פתיחת חלון' });
		await opener.click();
		const dialog = page.getByRole('dialog', { name: 'חיבור Claude Code' });
		await expect(dialog.getByRole('combobox', { name: 'המודל שהסוכן ישתמש בו' })).toBeFocused();
		for (let i = 0; i < 8; i++) {
			await page.keyboard.press('Tab');
			expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
		}
		await page.keyboard.press('Escape');
		await expect(dialog).toHaveCount(0);
		await expect(opener).toBeFocused();
	});

	test('a click outside a window closes it', async ({ page }) => {
		await openGallery(page);
		await frame(page, 'dialog', 'light-en').getByRole('button', { name: 'Open dialog' }).click();
		const dialog = page.getByRole('dialog', { name: 'Connect Claude Code' });
		await expect(dialog).toBeVisible();
		const box = await frame(page, 'dialog', 'light-en').boundingBox();
		if (!box) throw new Error('The frame has no box.');
		await page.mouse.click(box.x + 10, box.y + box.height - 10);
		await expect(dialog).toHaveCount(0);
	});

	test('the picker marks the chosen option and closes', async ({ page }) => {
		await openGallery(page);
		const area = frame(page, 'menus', 'light-en');
		await area.getByRole('button', { name: 'Advanced' }).click();
		const picker = page.getByRole('dialog', { name: 'Choose the detail level' });
		await expect(picker.getByRole('button', { name: /^Advanced/ })).toHaveAttribute('aria-pressed', 'true');
		await picker.getByRole('button', { name: /^Developer/ }).click();
		await expect(picker).toHaveCount(0);
		await expect(area.getByRole('button', { name: 'Developer' })).toBeVisible();
	});
});

test.describe('toast', () => {
	test('undo runs the action and confirms it', async ({ page }) => {
		await openGallery(page);
		const area = frame(page, 'toast', 'light-en');
		await area.getByRole('button', { name: 'Toast with undo' }).click();
		const shown = area.locator('.toast-region');
		await expect(shown).toContainText('The conversation was moved to the recycle bin.');
		await shown.getByRole('button', { name: 'Undo' }).click();
		await expect(shown).toContainText('The conversation was restored.');
	});
});

test.describe('page', () => {
	test('serves under / and sends the old addresses under /next/ there', async ({ page }) => {
		await page.goto('/next');
		await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/#\/chat$/);
		await page.goto('/next/#/models');
		await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/#\/models$/);
	});

	test('shows no errors in the console', async ({ page }) => {
		const errors: string[] = [];
		page.on('console', (message) => {
			if (message.type() === 'error') errors.push(message.text());
		});
		page.on('pageerror', (error) => errors.push(error.message));
		await openGallery(page);
		await frame(page, 'dialog', 'light-he').getByRole('button', { name: 'פתיחת חלון' }).click();
		await page.keyboard.press('Escape');
		expect(errors).toEqual([]);
	});
});
