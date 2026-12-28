// Wave UI-8: every keyboard shortcut of Settings > Keyboard shortcuts (parity row 1.12), also with a Hebrew keyboard
// layout, and the window that explains them. Esc, Enter and Shift+Enter in the message box are in chat.spec.ts.
import { expect, test, type Page } from '@playwright/test';
import { openApp } from './helpers';
import { busyEngine, seedConversation } from './screens';

const composer = (page: Page) => page.getByRole('textbox', { name: /^(הודעה|Message)$/ });

// A key as a Hebrew keyboard layout sends it: the letter is Hebrew, the place on the keyboard is the English letter.
async function hebrewKey(page: Page, key: string, code: string, modifiers: { ctrl?: boolean; alt?: boolean } = {}) {
	await page.evaluate(
		([key, code, ctrl, alt]) => {
			const target = document.activeElement ?? document.body;
			target.dispatchEvent(new KeyboardEvent('keydown', { key, code, ctrlKey: ctrl, altKey: alt, bubbles: true, cancelable: true }));
		},
		[key, code, modifiers.ctrl ?? false, modifiers.alt ?? false] as const
	);
}

async function chatRequests(page: Page): Promise<number> {
	// The requests that write: after an answer the window also asks the engine to read ahead (n_predict 0).
	return ((await (await page.request.get('/api/test/chat')).json()) as { requests: { body: { n_predict?: number } }[] }).requests.filter(({ body }) => body.n_predict !== 0).length;
}

test('the shortcuts of the window work with a Hebrew keyboard layout too', async ({ page }) => {
	await openApp(page, 'models', { level: 'advanced', live: busyEngine() });
	await hebrewKey(page, 'ל', 'KeyK', { ctrl: true });
	await expect(page.getByRole('dialog')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog')).toBeHidden();
	await hebrewKey(page, 'ת', 'Comma', { ctrl: true });
	await expect(page).toHaveURL(/#\/settings$/);
	await hebrewKey(page, 'מ', 'KeyN', { ctrl: true });
	await expect(page).toHaveURL(/#\/chat$/);
	await expect(composer(page)).toBeFocused();
	await page.locator('.rail [data-area="chat"]').focus();
	await hebrewKey(page, 'ך', 'KeyL', { ctrl: true });
	await expect(composer(page)).toBeFocused();
	await hebrewKey(page, '6', 'Digit6', { alt: true });
	await expect(page).toHaveURL(/#\/activity$/);
	await expect(page.locator('.rail [data-area="activity"]')).toBeFocused();
});

test('Ctrl+L goes to the message box, and Alt+1 to Alt+7 follow the rail of the advanced level', async ({ page }) => {
	await openApp(page, 'chat', { level: 'advanced', live: busyEngine() });
	await page.locator('.rail [data-area="models"]').focus();
	await page.keyboard.press('Control+l');
	await expect(composer(page)).toBeFocused();
	const order = ['chat', 'models', 'agents', 'tools', 'server', 'activity', 'settings'];
	for (const [index, id] of order.entries()) {
		await page.keyboard.press(`Alt+${index + 1}`);
		await expect(page).toHaveURL(new RegExp(`#/${id}$`));
		// The chat gives the focus to its message box.
		await expect(id === 'chat' ? composer(page) : page.locator(`.rail [data-area="${id}"]`)).toBeFocused();
	}
});

test('the shortcuts of a conversation: regenerate, copy, settings, prompts and the menu of the list', async ({ page, context }) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await openApp(page, 'chat', { level: 'advanced', live: busyEngine() });
	const id = await seedConversation(page);
	await page.locator(`.conv[data-conv="${id}"]`).click();
	await expect(page.locator('.msg-ai .md p').first()).toBeVisible();
	await page.request.post('/api/test/chat', { data: { reply: 'A new answer to the same question.', chunk: 40 } });

	// Ctrl+Shift+C copies the last answer.
	await page.locator('.msgs').focus();
	await page.keyboard.press('Control+Shift+C');
	await expect(page.locator('.msg-ai .copied')).toHaveCount(1);
	await expect(page.locator('.toast')).toHaveCount(0);
	expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Get-ChildItem');

	// Ctrl+Shift+R writes the last answer again, as a new version next to the old one.
	const before = await chatRequests(page);
	await page.keyboard.press('Control+Shift+R');
	await expect(page.locator('.msg-ai').last()).toContainText('A new answer to the same question.');
	expect(await chatRequests(page)).toBe(before + 1);
	await expect(page.locator('.msg-ai').last()).toContainText('2/2');

	// Ctrl+] opens and closes the settings of the conversation.
	const chat = page.locator('.chat');
	const closed = await chat.getAttribute('class');
	await page.keyboard.press('Control+]');
	await expect.poll(() => chat.getAttribute('class')).not.toBe(closed);
	await page.keyboard.press('Control+]');
	await expect.poll(() => chat.getAttribute('class')).toBe(closed);

	// "/" at the start of the message box lists the saved prompts.
	await composer(page).focus();
	await page.keyboard.type('/');
	await expect(page.getByRole('listbox')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('listbox')).toBeHidden();
	await composer(page).fill('');

	// Shift+F10 on a conversation of the list opens its actions, and Esc brings the focus back.
	const row = page.locator(`.conv[data-conv="${id}"]`);
	await row.focus();
	await page.keyboard.press('Shift+F10');
	const menu = page.getByRole('menu');
	await expect(menu).toBeVisible();
	await expect(menu.getByRole('menuitem').first()).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	await expect(row).toBeFocused();
});

test('the window of the shortcuts opens from the palette and lists every shortcut', async ({ page }) => {
	await openApp(page, 'chat');
	await page.keyboard.press('Control+k');
	// The search window loads with its first opening (wave UI-16), and Enter chooses only what shows.
	await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('קיצורי מקלדת');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/#\/settings\/keys$/);
	const panel = page.locator('[data-panel="keys"]');
	await expect(panel.locator('.krow')).toHaveCount(15);
	for (const keys of ['CtrlK', 'CtrlN', 'Ctrl,', 'Alt1–7', 'CtrlL', 'Enter', 'ShiftEnter', 'Esc', 'CtrlShiftR', 'CtrlShiftC', 'Ctrl]', '/', 'ShiftF10']) {
		await expect(panel.locator('.keys').filter({ hasText: new RegExp(`^${keys.replace(/[\]\\/^$.*+?()[{}|]/g, '\\$&')}$`) })).toHaveCount(1);
	}
	await expect(panel.locator('.krow').filter({ hasText: 'CtrlShiftSpace' })).toContainText('שאלה מהירה');
});

test('Esc closes the settings and focuses the composer, while the list returns focus to its toggle', async ({ page }) => {
	// Up to 1180 points the settings of the conversation lie over it, and below 1000 the list does too.
	await page.setViewportSize({ width: 1100, height: 800 });
	await openApp(page, 'chat', { level: 'advanced', live: busyEngine() });
	const chat = page.locator('[data-chat]');
	// A window that opens this small starts on the conversation, also when a wide one remembers open settings (wave UI-14).
	await expect(chat).toHaveClass(/insp-closed/);
	await page.locator('.chat-head [data-toggle="inspector"]').click();
	await expect(chat).not.toHaveClass(/insp-closed/);
	await page.locator('.inspector textarea').first().focus();
	await page.keyboard.press('Escape');
	await expect(chat).toHaveClass(/insp-closed/);
	await expect(composer(page)).toBeFocused();

	await page.setViewportSize({ width: 720, height: 450 });
	await expect(chat).toHaveClass(/list-closed/);
	await page.locator('.chat-head [data-toggle="list"]').click();
	await expect(chat).not.toHaveClass(/list-closed/);
	await page.locator('.conv-list').getByRole('button').first().focus();
	await page.keyboard.press('Escape');
	await expect(chat).toHaveClass(/list-closed/);
	await expect(page.locator('.chat-head [data-toggle="list"]')).toBeFocused();
});
