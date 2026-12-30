// Wave UI-8.2, note 23: the window shows no menu of Edge on a right click. The app shows one menu of its own, by place:
// a text field (cut, copy, paste, select all), selected text (copy), a link (open, copy the link), a chat message (its
// actions), a model row (the actions of its "..." menu) and a conversation in the list. Anywhere else: no menu at all.
import { expect, test, type Page } from '@playwright/test';
import { axe, openApp } from './helpers';
import { seedConversation } from './screens';

// The menu that is open now. The one before it may still be on its way out.
const menu = (page: Page) => page.getByRole('menu').and(page.locator('[data-state="open"]'));
const items = (page: Page) => menu(page).getByRole('menuitem');

// True when the page took the right click, so Edge would show no menu of its own.
async function rightClickTaken(page: Page, selector: string): Promise<boolean> {
	return page.locator(selector).first().evaluate((element) => {
		const box = element.getBoundingClientRect();
		const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: box.left + 4, clientY: box.top + 4 });
		element.dispatchEvent(event);
		return event.defaultPrevented;
	});
}

test.beforeEach(async ({ context }) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
});

test('a right click on an empty place shows no menu at all, and Edge shows none either', async ({ page }) => {
	await openApp(page, 'models');
	expect(await rightClickTaken(page, '.page-title')).toBe(true);
	await page.locator('.page-title:visible').click({ button: 'right' });
	await page.waitForTimeout(200);
	await expect(menu(page)).toHaveCount(0);
});

test('a text field: cut, copy, paste and select all work from the menu', async ({ page }) => {
	await openApp(page, 'chat');
	const field = page.getByRole('textbox', { name: 'הודעה' });
	await field.fill('hello world');
	// A right click inside the selection keeps it (outside it, the browser moves the caret to the click, as Windows does).
	await field.evaluate((element: HTMLTextAreaElement) => element.select());
	await field.click({ button: 'right', position: { x: 20, y: 10 } });
	await expect(menu(page)).toHaveAccessibleName('עריכת הטקסט');
	await expect(items(page)).toHaveText(['גזירה', 'העתקה', 'הדבקה', 'בחירת הכול']);
	expect(await axe(page)).toEqual([]);
	await items(page).filter({ hasText: 'העתקה' }).click();
	await expect(menu(page)).toHaveCount(0);
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('hello world');
	// The field has its focus and its selection back.
	await expect(field).toBeFocused();
	expect(await field.evaluate((element: HTMLTextAreaElement) => [element.selectionStart, element.selectionEnd])).toEqual([0, 11]);

	// From here the menu opens from the keyboard, so the selection is exactly what the test set.
	await field.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(0, 6));
	await page.keyboard.press('Shift+F10');
	await items(page).filter({ hasText: 'גזירה' }).click();
	await expect(field).toHaveValue('world');
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('hello ');

	await field.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(5, 5));
	await page.keyboard.press('Shift+F10');
	// Nothing is selected: cut and copy wait for a selection.
	await expect(items(page).filter({ hasText: 'גזירה' })).toHaveAttribute('data-disabled', '');
	await expect(items(page).filter({ hasText: 'העתקה' })).toHaveAttribute('data-disabled', '');
	await items(page).filter({ hasText: 'הדבקה' }).click();
	await expect(field).toHaveValue('worldhello ');

	await page.keyboard.press('Shift+F10');
	await items(page).filter({ hasText: 'בחירת הכול' }).click();
	expect(await field.evaluate((element: HTMLTextAreaElement) => [element.selectionStart, element.selectionEnd])).toEqual([0, 11]);
	// Ctrl+Z undoes the paste, as after Ctrl+V: the menu goes through the editing commands of the field.
	await page.keyboard.press('Control+z');
	await expect(field).toHaveValue('world');
});

test('a field that cannot be changed offers copy only, and a password field never copies', async ({ page }) => {
	await openApp(page, 'chat');
	const field = page.getByRole('textbox', { name: 'הודעה' });
	await field.fill('secret');
	await field.evaluate((element: HTMLTextAreaElement) => {
		element.readOnly = true;
		element.select();
	});
	await page.keyboard.press('Shift+F10');
	await expect(items(page).filter({ hasText: 'העתקה' })).not.toHaveAttribute('data-disabled', '');
	await expect(items(page).filter({ hasText: 'גזירה' })).toHaveAttribute('data-disabled', '');
	await expect(items(page).filter({ hasText: 'הדבקה' })).toHaveAttribute('data-disabled', '');
	await page.keyboard.press('Escape');
	await field.evaluate((element: HTMLTextAreaElement) => {
		const input = Object.assign(document.createElement('input'), { type: 'password', value: 'hunter2' });
		element.after(input);
		input.focus();
		input.select();
	});
	await page.keyboard.press('Shift+F10');
	await expect(items(page).filter({ hasText: 'העתקה' })).toHaveAttribute('data-disabled', '');
	await expect(items(page).filter({ hasText: 'גזירה' })).toHaveAttribute('data-disabled', '');
	await page.keyboard.press('Escape');
});

test('the menu key and Shift+F10 open the menu of a field from the keyboard', async ({ page }) => {
	await openApp(page, 'chat');
	const field = page.getByRole('textbox', { name: 'הודעה' });
	await field.fill('abc');
	await field.focus();
	await page.keyboard.press('Shift+F10');
	await expect(menu(page)).toBeVisible();
	// The focus is in the menu, so the arrows move between its items.
	await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role="menu"]') !== null)).toBe(true);
	await page.keyboard.press('Escape');
	await expect(menu(page)).toHaveCount(0);
	await expect(field).toBeFocused();
	await page.keyboard.press('ContextMenu');
	await expect(menu(page)).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(field).toBeFocused();
});

test('selected text: the menu copies it, also inside an answer', async ({ page }) => {
	await openApp(page, 'chat');
	const id = await seedConversation(page);
	await page.goto(`/#/chat/${id}`);
	const paragraph = page.locator('.msg-ai .md p').first();
	await expect(paragraph).toBeVisible();
	await paragraph.evaluate((element) => {
		const range = document.createRange();
		range.selectNodeContents(element);
		getSelection()!.removeAllRanges();
		getSelection()!.addRange(range);
	});
	const text = await paragraph.evaluate(() => getSelection()!.toString());
	await paragraph.click({ button: 'right' });
	await expect(menu(page)).toHaveAccessibleName('הטקסט המסומן');
	await expect(items(page)).toHaveText(['העתקה']);
	await items(page).click();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(text);
});

test('a chat message: its actions, as the buttons under it', async ({ page }) => {
	await openApp(page, 'chat', { level: 'advanced' });
	const id = await seedConversation(page);
	await page.goto(`/#/chat/${id}`);
	await expect(page.locator('.msg-ai .md p').first()).toBeVisible();
	await page.locator('.msg-ai').first().click({ button: 'right', position: { x: 30, y: 8 } });
	await expect(menu(page)).toHaveAccessibleName('פעולות על התשובה');
	await expect(items(page)).toHaveText(['העתקה', 'יצירה מחדש', 'ענף חדש מהתשובה הזו', 'עריכה']);
	await items(page).filter({ hasText: 'העתקה' }).click();
	// A check mark on the copy button says it, without a message over the screen.
	await expect(page.locator('.msg-ai .copied')).toHaveCount(1);
	await expect(page.locator('.toast')).toHaveCount(0);
	expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Get-ChildItem');
	await page.locator('.msg-user .bubble').first().click({ button: 'right' });
	await expect(menu(page)).toHaveAccessibleName('פעולות על ההודעה');
	await expect(items(page)).toHaveText(['העתקה', 'עריכה']);
	await page.keyboard.press('Escape');
});

test('a link: open it or copy it', async ({ page }) => {
	await openApp(page, 'chat');
	const link = page.locator('.rail a[data-area="models"]');
	await link.click({ button: 'right' });
	await expect(menu(page)).toHaveAccessibleName('הקישור');
	await expect(items(page)).toHaveText(['פתיחת הקישור', 'העתקת הקישור']);
	await items(page).filter({ hasText: 'העתקת הקישור' }).click();
	await expect(page.locator('.toast')).toContainText('הקישור הועתק.');
	expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/#\/models$/);
	await link.click({ button: 'right' });
	await items(page).filter({ hasText: 'פתיחת הקישור' }).click();
	await expect(page).toHaveURL(/#\/models$/);
});

test('a model row: the same actions as its "..." menu', async ({ page }) => {
	await openApp(page, 'models');
	const row = page.locator('[data-model]').first();
	await row.getByRole('button', { name: 'עוד', exact: true }).click();
	const dots = await items(page).allTextContents();
	await page.keyboard.press('Escape');
	await expect(menu(page)).toHaveCount(0);
	await row.locator('.caps, .fit').first().click({ button: 'right' });
	await expect(items(page)).toHaveText(dots);
	await items(page).filter({ hasText: 'עמוד המודל וההגדרות' }).click();
	await expect(page).toHaveURL(/#\/models\/[^/]+$/);
});

test('a conversation in the list: rename, pin and delete', async ({ page }) => {
	await openApp(page, 'chat');
	await seedConversation(page, 'Plan for the week');
	await page.reload();
	await page.locator('.conv', { hasText: 'Plan for the week' }).click({ button: 'right' });
	await expect(items(page).filter({ hasText: 'שינוי שם' })).toBeVisible();
	await expect(items(page).filter({ hasText: 'הצמדה' })).toBeVisible();
	await expect(items(page).filter({ hasText: 'העברה לסל המחזור' })).toBeVisible();
	await page.keyboard.press('Escape');
});
