// Wave UI-11, part 2: projects. Their conversations, instructions, files and model.
import { expect, test, type Page } from '@playwright/test';
import { docxOf } from '../unit/zip-file';
import { axe, go, said } from './helpers';
import { addProject, ask, composer, menuOf, open, openProject, projects, row, script, state, store, toast } from './ui11-helpers';

const view = (page: Page) => page.locator('[data-project-view]');
const sheet = (page: Page) => page.getByRole('dialog', { name: 'פרויקט חדש' });
const instructions = (page: Page) => page.getByRole('textbox', { name: 'הוראות לפרויקט' });
const meter = (page: Page) => page.locator('[data-meter]');
const text = (name: string, content: string, mimeType = 'text/plain') => ({ name, mimeType, buffer: Buffer.from(content) });

test.describe('a new project', () => {
	test('is made from the list, and its first message has the instructions and the files', async ({ page }) => {
		await open(page);
		await page.getByRole('button', { name: 'פרויקט חדש' }).click();
		await expect(sheet(page).getByRole('textbox', { name: 'שם', exact: true })).toBeFocused();
		await sheet(page).getByRole('button', { name: 'יצירת פרויקט' }).click();
		await expect(sheet(page).getByRole('alert')).toHaveText('צריך לתת לפרויקט שם.');
		await expect(sheet(page).getByRole('textbox', { name: 'שם', exact: true })).toBeFocused();
		await page.keyboard.type('Books');
		await sheet(page).getByRole('textbox', { name: 'הוראות לכל השיחות בפרויקט' }).fill('לענות בקצרה.');
		await sheet(page).locator('[data-project-files]').setInputFiles([text('prices.md', 'A book is 50.'), { name: 'plan.docx', mimeType: '', buffer: Buffer.from(docxOf('<w:p><w:r><w:t>Open in May</w:t></w:r></w:p>')) }, text('photo.png', 'x', 'image/png')]);
		await expect(sheet(page).locator('.pfile')).toHaveCount(2);
		await expect(toast(page)).toContainText('אי אפשר לקרוא טקסט מתוך "photo.png"');
		await sheet(page).getByRole('button', { name: 'יצירת פרויקט' }).click();
		await expect(page.locator('.proj-head h2')).toHaveText('Books');
		await expect(page).toHaveURL(/#\/chat\/project\/[0-9a-f]+$/);
		await expect(page.locator('.conv-proj[aria-current="true"]')).toContainText('Books');
		await expect(view(page).locator('.pfile .nm')).toHaveText(['prices.md', 'plan.docx']);
		await expect(view(page)).toContainText('עוד אין שיחות בפרויקט');

		await expect(composer(page)).toHaveAttribute('placeholder', 'ההודעה הראשונה תפתח שיחה חדשה בפרויקט Books');
		await ask(page, 'כמה עולה ספר?');
		await expect(page.locator('.msg-ai')).toBeVisible();
		await expect(page).toHaveURL(/#\/chat\/[0-9a-f]{32}$/);
		// The answer shows a moment before its request leaves.
		await expect.poll(async () => (await state(page)).requests.length).toBe(1);
		const { requests, conversations } = await state(page);
		expect(conversations).toHaveLength(1);
		expect(conversations[0]?.project).toBe((await projects(page))[0]?.id);
		const system = requests[0]?.body.messages[0];
		expect(system?.role).toBe('system');
		expect(system?.content).toMatch(/Instructions for this project:\nלענות בקצרה\.[\s\S]*prices\.md ---\nA book is 50\.[\s\S]*plan\.docx ---\nOpen in May/);
		await expect(page.locator('.conv-proj').first()).toContainText('Books1');
	});

	test('a sheet that was closed starts empty the next time', async ({ page }) => {
		await open(page);
		await page.getByRole('button', { name: 'פרויקט חדש' }).click();
		await sheet(page).getByRole('textbox', { name: 'שם', exact: true }).fill('Draft');
		await sheet(page).locator('[data-project-files]').setInputFiles([text('a.txt', 'a')]);
		await expect(sheet(page).locator('.pfile')).toHaveCount(1);
		await page.keyboard.press('Escape');
		await expect(sheet(page)).toBeHidden();
		expect(await projects(page)).toEqual([]);
		await page.keyboard.press('Control+k');
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('פרויקט חדש');
		await page.keyboard.press('Enter');
		await expect(sheet(page).getByRole('textbox', { name: 'שם', exact: true })).toHaveValue('');
		await expect(sheet(page).locator('.pfile')).toHaveCount(0);
	});
});

test.describe('the screen of a project', () => {
	test('saves the name and the instructions, and shows what another window changed', async ({ page }) => {
		await open(page);
		const id = await openProject(page, 'Books', { instructions: 'old' });
		await instructions(page).fill('new words');
		await instructions(page).blur();
		await expect(said(page)).toContainText('ההוראות נשמרו');
		expect((await projects(page))[0]?.instructions).toBe('new words');

		await page.getByRole('button', { name: 'עוד פעולות על הפרויקט' }).click();
		await page.getByRole('menuitem', { name: 'שינוי שם' }).click();
		const field = page.getByRole('textbox', { name: 'השם החדש של הפרויקט' });
		await expect(field).toBeFocused();
		await field.fill('Wrong');
		await page.keyboard.press('Escape');
		await expect(page.locator('.proj-head h2')).toHaveText('Books');
		await page.getByRole('button', { name: 'עוד פעולות על הפרויקט' }).click();
		await page.getByRole('menuitem', { name: 'שינוי שם' }).click();
		await expect(field).toBeFocused();
		await field.fill('Shop');
		await page.keyboard.press('Enter');
		await expect(page.locator('.conv-proj').first()).toContainText('Shop');

		const { revision } = (await projects(page))[0]!;
		await page.request.patch(`/api/projects/${id}`, { data: { instructions: 'from another window', revision } });
		await expect(instructions(page)).toHaveValue('from another window');
		// Words that the user is writing stay, and the other window is not overwritten.
		await instructions(page).fill('mine');
		await page.request.patch(`/api/projects/${id}`, { data: { instructions: 'theirs', revision: revision + 1 } });
		await page.waitForTimeout(300);
		await expect(instructions(page)).toHaveValue('mine');
		await instructions(page).blur();
		await expect(toast(page).last()).toContainText('הפרויקט השתנה בחלון אחר');
		expect((await projects(page))[0]?.instructions).toBe('theirs');
	});

	test('instructions that were just written are saved when the screen closes', async ({ page }) => {
		await open(page);
		await openProject(page, 'Books');
		await instructions(page).fill('quick words');
		await page.keyboard.press('Control+n');
		await expect(page).toHaveURL(/#\/chat$/);
		await expect.poll(async () => (await projects(page))[0]?.instructions).toBe('quick words');
		// Ctrl+N is a conversation outside of any project.
		await expect(page.locator('[data-new-in]')).toHaveCount(0);
		await expect(composer(page)).toHaveAttribute('placeholder', /מה תרצו לשאול/);
	});

	test('takes files by choice and by a drop, replaces a newer version and removes', async ({ page }) => {
		await open(page, { level: 'advanced' });
		await openProject(page, 'Books', { files: [{ name: 'a.txt', size: 1, text: 'one' }] });
		await view(page).locator('[data-project-files]').setInputFiles([text('a.txt', 'two')]);
		await expect(toast(page).last()).toContainText('הקובץ "a.txt" כבר היה בפרויקט');
		await expect(view(page).locator('.pfile')).toHaveCount(1);
		await page.locator('.chat').evaluate((element) => {
			const data = new DataTransfer();
			data.items.add(new File(['dropped'], 'b.md', { type: 'text/markdown' }));
			for (const type of ['dragenter', 'dragover', 'drop']) element.querySelector('.proj')?.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
		});
		await expect(view(page).locator('.pfile .nm')).toHaveText(['a.txt', 'b.md']);
		await expect(page.locator('.composer')).not.toContainText('b.md');
		await expect(view(page).locator('.pfile .sub').last()).toContainText(/טקסט · \d+ טוקנים/);
		await view(page).getByRole('button', { name: 'הסרת a.txt מהפרויקט' }).click();
		await expect(view(page).locator('.pfile .nm')).toHaveText(['b.md']);
		await expect(view(page).getByRole('button', { name: 'הסרת b.md מהפרויקט' })).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(view(page)).toContainText('עוד אין קבצים');
		await expect(view(page).getByRole('button', { name: 'הוספת קבצים' })).toBeFocused();
	});

	test('the meter says how much of the context the files take', async ({ page }) => {
		await open(page);
		await openProject(page, 'Books', { files: [{ name: 'a.txt', size: 1, text: 'word '.repeat(500) }] });
		await script(page, { tokens: 3277 });
		await page.reload();
		await expect(meter(page)).toContainText('הפרויקט תופס 10% מהמקום');
		await expect(meter(page).getByRole('status')).toHaveCount(0);
		await script(page, { tokens: 20000 });
		await page.reload();
		await expect(meter(page).getByRole('status')).toContainText('זה יותר מחצי מהמקום');
		await script(page, { tokens: 32000 });
		await page.reload();
		await expect(meter(page).getByRole('status')).toContainText('לא נשאר מקום לתשובה');
		await page.request.post('/api/test/live', { data: { models: { data: [], stale: false } } });
		await expect(meter(page)).toContainText('כשמודל יהיה טעון');
	});

	test('deleting it keeps the conversations', async ({ page }) => {
		await open(page);
		const id = await openProject(page, 'Books');
		await store(page, 'שיחה בפנים', ['a', 'b'], { project: id });
		await expect(view(page).locator('.sres')).toContainText('שיחה בפנים');
		await expect(view(page).locator('.sres')).toContainText('שתי הודעות');
		await page.getByRole('button', { name: 'עוד פעולות על הפרויקט' }).click();
		await page.getByRole('menuitem', { name: 'מחיקת הפרויקט' }).click();
		const ask = page.getByRole('alertdialog');
		await expect(ask).toContainText('השיחות לא יימחקו');
		await ask.getByRole('button', { name: 'מחיקת הפרויקט' }).click();
		await expect(said(page)).toContainText('הפרויקט "Books" נמחק');
		await expect(page).toHaveURL(/#\/chat$/);
		await expect(page.locator('[data-project]')).toHaveCount(0);
		await expect(row(page, 'שיחה בפנים')).toBeVisible();
		await expect.poll(async () => (await state(page)).conversations[0]?.project).toBeUndefined();
	});

	test('an address of a project that is not there goes to a new conversation', async ({ page }) => {
		await open(page);
		await go(page, 'chat/project/0123456789abcdef0123456789abcdef');
		await expect(toast(page)).toContainText('הפרויקט לא נמצא');
		await expect(page).toHaveURL(/#\/chat$/);
	});

	test('offers to load its model, and does not load it by itself', async ({ page }) => {
		await open(page);
		await openProject(page, 'Books');
		await view(page).getByRole('combobox', { name: 'מודל לשיחות בפרויקט' }).selectOption({ label: 'Gemma 3 12B' });
		await expect(said(page)).toContainText('שיחות חדשות בפרויקט ישתמשו ב-Gemma 3 12B');
		await page.locator('[data-project-chat]').click();
		await expect(page.locator('[data-new-in]')).toContainText('בפרויקט Books');
		await expect(composer(page)).toBeFocused();
		const offer = page.locator('[data-project-model]');
		await expect(offer).toContainText('לפרויקט הזה נבחר המודל Gemma 3 12B, והוא לא טעון עכשיו');
		await offer.getByRole('button').click();
		await expect(offer).toHaveCount(0);
		await ask(page, 'שלום');
		await expect.poll(async () => (await state(page)).requests[0]?.body.model).toBe('gemma-3-12b');
	});
});

test.describe('moving a conversation', () => {
	test('with the keyboard, into a project, out of it, and into a new one', async ({ page }) => {
		await open(page);
		const id = await addProject(page, 'Books', { instructions: 'Short.' });
		await addProject(page, 'Studies');
		await store(page, 'שיחה', ['a', 'b']);
		await row(page, 'שיחה').locator('.conv').focus();
		await page.keyboard.press('Tab');
		await page.keyboard.press('Enter');
		await page.getByRole('menuitem', { name: 'העברה לפרויקט' }).press('Enter');
		await expect(page.getByRole('menuitem', { name: 'חזרה' })).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(page.getByRole('menuitem', { name: 'שינוי שם' })).toBeFocused();
		await page.getByRole('menuitem', { name: 'העברה לפרויקט' }).press('Enter');
		await expect(page.getByRole('menuitem', { name: 'בלי פרויקט' })).toHaveCount(0);
		await page.keyboard.press('ArrowDown');
		await expect(page.getByRole('menuitem', { name: 'Books' })).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(said(page)).toContainText('השיחה הועברה לפרויקט Books');
		await expect(page.locator(`[data-project="${id}"] .n`)).toHaveText('1');

		await row(page, 'שיחה').locator('.conv').click();
		await expect(page.locator('.msg-ai')).toHaveCount(1);
		await ask(page, 'ועוד?');
		await expect.poll(async () => (await state(page)).requests.length).toBe(1);
		expect((await state(page)).requests[0]?.body.messages[0]?.content).toContain('Short.');
		await expect(page.locator('.send-btn')).toHaveAccessibleName('הקלטת קול');

		await menuOf(page, 'שיחה');
		await page.getByRole('menuitem', { name: 'העברה לפרויקט' }).click();
		await expect(page.getByRole('menuitem', { name: /Books.*השיחה נמצאת כאן/ })).toBeVisible();
		await page.getByRole('menuitem', { name: 'בלי פרויקט' }).click();
		await expect(page.locator(`[data-project="${id}"] .n`)).toHaveText('0');

		await menuOf(page, 'שיחה');
		await page.getByRole('menuitem', { name: 'העברה לפרויקט' }).click();
		await page.getByRole('menuitem', { name: 'פרויקט חדש' }).click();
		await sheet(page).getByRole('textbox', { name: 'שם', exact: true }).fill('Third');
		await page.keyboard.press('Enter');
		await expect(said(page)).toContainText('הפרויקט "Third" נוצר, והשיחה הועברה אליו');
		await expect(page.locator('.conv-proj').filter({ hasText: 'Third' }).locator('.n')).toHaveText('1');
	});

	test('the time of a conversation is not under the button of its open menu', async ({ page }) => {
		await open(page);
		await store(page, 'שיחה', ['q', 'a']);
		await menuOf(page, 'שיחה');
		await page.getByRole('menuitem', { name: 'שינוי שם' }).hover();
		await expect(row(page, 'שיחה').locator('.when')).toBeHidden();
	});

	test('the search window opens a project', async ({ page }) => {
		await open(page);
		const id = await addProject(page, 'Books');
		await expect(page.locator(`[data-project="${id}"]`)).toBeVisible();
		await page.keyboard.press('Control+k');
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('book');
		await page.getByRole('option', { name: /Books/ }).click();
		await expect(view(page)).toBeVisible();
	});
});

for (const theme of ['light', 'dark'] as const) {
	test(`no accessibility problems, ${theme}`, async ({ page }) => {
		await open(page, { theme, level: 'advanced' });
		const id = await openProject(page, 'Books', { model: 'gemma-3-12b', files: [{ name: 'a.txt', size: 1, text: 'word '.repeat(9000) }] });
		await store(page, 'שיחה בפנים', ['a', 'b'], { project: id });
		await expect(meter(page)).toBeVisible();
		await expect(page.locator('[data-project-model]')).toBeVisible();
		expect(await axe(page)).toEqual([]);
		await page.locator('[data-project-chat]').click();
		await expect(page.locator('[data-new-in]')).toBeVisible();
		expect(await axe(page)).toEqual([]);
		await page.getByRole('button', { name: 'פרויקט חדש' }).click();
		await sheet(page).locator('[data-project-files]').setInputFiles([text('a.txt', 'a')]);
		await sheet(page).getByRole('button', { name: 'יצירת פרויקט' }).click();
		await expect(sheet(page).getByRole('alert')).toBeVisible();
		expect(await axe(page)).toEqual([]);
	});
}
