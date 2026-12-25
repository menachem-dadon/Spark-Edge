// The search of the settings (note 4 of wave UI-12): every setting by its name, its description and its English name, in the
// settings screen and in the search window.
import { expect, test, type Page } from '@playwright/test';
import { axe, openApp } from './helpers';

const field = (page: Page) => page.getByRole('searchbox', { name: 'חיפוש הגדרה' }).or(page.getByRole('textbox', { name: 'חיפוש הגדרה' }));
const hits = (page: Page) => page.locator('.snav-hit');
const found = (page: Page) => page.locator('.palette [role=option]');
const marked = (page: Page) => page.locator('.spanel .pointed');

test('a setting opens in its topic, in sight and marked', async ({ page }) => {
	await openApp(page, 'settings', { level: 'developer' });
	await field(page).fill('דחיסה');
	await expect(hits(page).first()).toContainText('דחיסה');
	await expect(hits(page).first().locator('mark')).toHaveText('דחיסה');
	await expect(hits(page).filter({ hasText: 'מתי לדחוס' })).toHaveCount(1);
	await expect(page.locator('.snav-item')).toHaveText(['צ\'אט']);
	expect(await axe(page)).toEqual([]);
	await hits(page).first().click();
	await expect(page).toHaveURL(/#\/settings\/chat$/);
	await expect(marked(page)).toHaveCount(1);
	await expect(marked(page).locator('.srow-title')).toContainText('דחיסה');
	await expect(marked(page)).toBeInViewport({ ratio: 1 });
	await expect(marked(page).locator(':focus')).toHaveCount(1);
	// The results stay for the next setting, and the mark goes away by itself.
	await expect(hits(page).first()).toBeVisible();
	await expect(marked(page)).toHaveCount(0);
});

test('the English name and the words of the description find a setting too', async ({ page }) => {
	await openApp(page, 'settings', { level: 'developer' });
	await field(page).fill('max tokens');
	await expect(hits(page).first()).toContainText('אורך תשובה מרבי');
	await field(page).fill('gated');
	await expect(hits(page)).toHaveText(['חשבון Hugging Face']);
	await field(page).fill('אין כזה');
	await expect(hits(page)).toHaveCount(0);
	await expect(page.getByText('אין הגדרה בשם הזה.')).toBeVisible();
	await field(page).fill('');
	await expect(page.locator('.snav-item')).toHaveCount(9);
});

test('a setting of a higher level says so, and shows after the level changes', async ({ page }) => {
	await openApp(page, 'settings', { level: 'basic' });
	await field(page).fill('Stop Strings');
	const hit = hits(page).filter({ hasText: 'Stop Strings' });
	await expect(hit.locator('.badge-lvl')).toBeVisible();
	await hit.click();
	await expect(page.locator('.toast')).toContainText('מופיעה רק ברמת הפירוט "מתקדם"');
	await expect(marked(page)).toHaveCount(0);
	await page.locator('.toast').getByRole('button', { name: 'מעבר לרמה הזו' }).click();
	await expect(marked(page).locator('.srow-title')).toContainText('Stop Strings');
	await expect(marked(page)).toBeInViewport({ ratio: 1 });
	await expect(hit.locator('.badge-lvl')).toHaveCount(0);
});

test('the keyboard goes through the results, opens one, and Esc clears the field', async ({ page }) => {
	await openApp(page, 'settings', { level: 'developer' });
	await field(page).fill('הקלטה');
	await expect(hits(page).first()).toBeVisible();
	await page.keyboard.press('ArrowDown');
	await expect(page.locator('.snav-item').first()).toBeFocused();
	await page.keyboard.press('ArrowDown');
	await expect(hits(page).first()).toBeFocused();
	await page.keyboard.press('ArrowUp');
	await page.keyboard.press('ArrowUp');
	await expect(field(page)).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(marked(page)).toHaveCount(1);
	await field(page).focus();
	await page.keyboard.press('Escape');
	await expect(field(page)).toHaveValue('');
	await expect(page.locator('.snav-item')).toHaveCount(9);
});

test('a setting that depends on another one says why it is not there', async ({ page }) => {
	await openApp(page, 'settings', { level: 'developer' });
	await field(page).fill('תבנית לבקשת הכותרת');
	const hit = hits(page).first();
	await hit.click();
	await expect(page.locator('.toast')).toContainText('תלויה בהגדרה אחרת');
});

test('the search window finds the settings, and opens one from another screen', async ({ page }) => {
	await openApp(page, 'models', { level: 'basic' });
	await page.keyboard.press('Control+k');
	await page.keyboard.type('stop strings');
	const row = found(page).filter({ hasText: 'ברמת פירוט: מתקדם' });
	await expect(row).toHaveCount(1);
	await expect(row).toContainText('צ\'אט');
	await page.keyboard.press('Escape');
	await page.keyboard.press('Control+k');
	await page.keyboard.type('שפת הדיבור');
	await expect(found(page).first()).toBeVisible();
	await page.keyboard.press('Escape');
	await page.keyboard.press('Control+k');
	await page.keyboard.type('סוללה');
	await found(page).first().click();
	await expect(page).toHaveURL(/#\/settings\/general$/);
	await expect(marked(page)).toHaveCount(1);
	await expect(marked(page).locator(':focus')).toHaveCount(1);
});
