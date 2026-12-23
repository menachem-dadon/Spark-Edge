// Wave UI-11, part 3: conversations as Markdown, PDF and Word files (15.18).
import { readFile } from 'node:fs/promises';
import { expect, test, type Download, type Page } from '@playwright/test';
import { unzip } from '../../src/lib/features/chat/zip';
import { axe, go } from './helpers';
import { addProject, menuOf, open, store, toast } from './ui11-helpers';

const sheet = (page: Page) => page.getByRole('dialog', { name: /ייצוא/ });
const button = (page: Page) => sheet(page).locator('[data-export-go]');
const format = (page: Page, name: string) => sheet(page).getByRole('radio', { name });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==', 'base64');

async function filesOf(download: Download): Promise<Map<string, Blob>> {
	const bytes = new Uint8Array(await readFile(await download.path()));
	return new Map((await unzip(bytes, { limit: 1e8 })).map((file) => [file.name, file.blob]));
}

// What the page sends to be printed. The answer is that of the manager.
async function pdf(page: Page, answer: 'ok' | 'never' | 'unavailable' = 'ok') {
	const sent: { name: string; html: string }[] = [];
	await page.route('**/api/export/pdf', async (route) => {
		const body = route.request().postDataJSON() as { name: string; html: string };
		sent.push(body);
		if (answer === 'ok') await route.fulfill({ json: { path: `C:\\Downloads\\${body.name}.pdf`, name: `${body.name}.pdf`, folder: 'C:\\Downloads' } });
		if (answer === 'unavailable') await route.fulfill({ status: 501, json: { error: 'No WebView2.', code: 'pdf_unavailable' } });
	});
	return sent;
}

async function save(page: Page): Promise<Download> {
	const download = page.waitForEvent('download');
	await button(page).click();
	return download;
}

test.describe('export', () => {
	test('a conversation becomes a PDF, with a preview, and its folder opens', async ({ page }) => {
		const sent = await pdf(page);
		await open(page);
		await store(page, 'שיחה: א/ב', ['מה **זה**?', 'זו תשובה עם `code`.\n\nEnglish line.']);
		await menuOf(page, 'שיחה: א/ב');
		await page.getByRole('menuitem', { name: 'ייצוא' }).click();
		await expect(sheet(page)).toHaveAccessibleName('ייצוא שיחה');
		await expect(format(page, 'PDF')).toBeChecked();
		await expect(sheet(page).locator('.doc-page')).toContainText('זו תשובה עם code.');
		expect(await axe(page)).toEqual([]);
		await button(page).click();
		await expect(toast(page)).toContainText('השיחה נשמרה בתיקיית ההורדות: שיחה א ב.pdf');
		await expect(sheet(page)).toHaveCount(0);
		expect(sent).toHaveLength(1);
		expect(sent[0]!.html).toContain('<b');
		expect(sent[0]!.html).toContain('<p dir="ltr">English line.</p>');
		expect(sent[0]!.html).not.toContain('<script');
		const shown: unknown[] = [];
		await page.route('**/api/reveal', async (route) => {
			shown.push(route.request().postDataJSON());
			await route.fulfill({ json: { ok: true, opened: true } });
		});
		await toast(page).getByRole('button', { name: 'הצגה בתיקייה' }).click();
		await expect.poll(() => shown).toEqual([{ path: 'C:\\Downloads\\שיחה א ב.pdf' }]);
	});

	test('the keyboard moves between the formats, and the options change the file', async ({ page }) => {
		const sent = await pdf(page);
		await open(page);
		const id = await store(page, 'אפשרויות', ['q', 'a']);
		const stored = (await (await page.request.get(`/api/conversations/${id}`)).json()) as { revision: number; messages: Record<string, unknown>[] };
		Object.assign(stored.messages[1]!, { reasoning: 'secret thought', timings: { predicted_n: 12, predicted_per_second: 3.14 } });
		expect((await page.request.put(`/api/conversations/${id}`, { data: stored })).ok()).toBe(true);
		await go(page, `chat/${id}`);
		await expect(page.locator('.msg-ai')).toHaveCount(1);
		await page.keyboard.press('Control+k');
		await page.keyboard.insertText('ייצוא השיחה');
		await page.getByRole('option', { name: /ייצוא השיחה/ }).click();
		await expect(sheet(page).locator('.doc-page')).toContainText('3.1 טוקנים/שנ׳');
		await format(page, 'PDF').focus();
		await page.keyboard.press('ArrowRight');
		await expect(format(page, 'Markdown')).toBeFocused();
		await expect(sheet(page).locator('.md-prev')).toContainText('# אפשרויות');
		await expect(sheet(page).getByLabel('כיוון הטקסט')).toBeDisabled();
		await page.keyboard.press('ArrowLeft');
		await expect(format(page, 'PDF')).toBeChecked();
		await sheet(page).getByLabel('לכלול את נתוני המנוע').uncheck();
		await sheet(page).getByLabel('לכלול את החשיבה').check();
		await sheet(page).getByLabel('כיוון הטקסט').selectOption('rtl');
		await expect(sheet(page).locator('.doc-page')).toContainText('secret thought');
		await expect(sheet(page).locator('.doc-page')).not.toContainText('טוקנים');
		await button(page).click();
		await expect(sheet(page)).toHaveCount(0);
		expect(sent[0]!.html).toContain('secret thought');
		expect(sent[0]!.html).toContain('<p dir="rtl">a</p>');
	});

	test('Markdown is a text file, and a zip when there are files', async ({ page }) => {
		await open(page);
		const picture = (await (await page.request.post('/api/attachments', { data: PNG, headers: { 'X-File-Name': 'pic.png', 'Content-Type': 'image/png' } })).json()) as { id: string };
		await store(page, 'טקסט', ['q', '- a']);
		const messages = [{ id: 'u', parent: null, children: [], role: 'user', content: 'ראה', created_at: 1, extra: [{ type: 'image', name: 'pic.png', attachment: picture.id }, { type: 'text', name: 'notes.txt', text: 'hello' }, { type: 'pdf', name: 'gone.pdf', attachment: 'f'.repeat(32) }] }];
		await page.request.post('/api/conversations', { data: { name: 'תמונה', model: 'm', settings: {}, messages, current: 'u' } });
		await menuOf(page, 'טקסט');
		await page.getByRole('menuitem', { name: 'ייצוא' }).click();
		await format(page, 'Markdown').click();
		const text = await save(page);
		expect(text.suggestedFilename()).toBe('טקסט.md');
		expect(await readFile(await text.path(), 'utf8')).toMatch(/^# טקסט\n\n\*.*יוצא מ-Spark Edge\*\n\n\*\*אתם:\*\*\n\nq\n\n\*\*התשובה \(.*\):\*\*\n\n- a\n$/);
		await menuOf(page, 'תמונה');
		await page.getByRole('menuitem', { name: 'ייצוא' }).click();
		await format(page, 'Markdown').click();
		const zip = await save(page);
		expect(zip.suggestedFilename()).toBe('תמונה.zip');
		const files = await filesOf(zip);
		expect([...files.keys()]).toEqual(['תמונה files/pic.png', 'תמונה files/notes.txt', 'תמונה.md']);
		expect(Buffer.from(await files.get('תמונה files/pic.png')!.arrayBuffer())).toEqual(PNG);
		expect(await files.get('תמונה.md')!.text()).toContain('![pic.png](<תמונה files/pic.png>)');
		await expect(toast(page).last()).toContainText('קובץ מצורף אחד');
	});

	test('Word gets pictures of the attached files and of the diagrams', async ({ page }) => {
		await open(page);
		const picture = (await (await page.request.post('/api/attachments', { data: PNG, headers: { 'X-File-Name': 'pic.png', 'Content-Type': 'image/png' } })).json()) as { id: string };
		const id = await store(page, 'מסמך', ['q', '```mermaid\nflowchart TD\n A[שלום] --> B[End]\n```']);
		const stored = (await (await page.request.get(`/api/conversations/${id}`)).json()) as { messages: Record<string, unknown>[] };
		stored.messages[0]!.extra = [{ type: 'image', name: 'pic.png', attachment: picture.id }];
		await page.request.put(`/api/conversations/${id}`, { data: stored });
		await menuOf(page, 'מסמך');
		await page.getByRole('menuitem', { name: 'ייצוא' }).click();
		await format(page, 'Word').click();
		const download = await save(page);
		expect(download.suggestedFilename()).toBe('מסמך.docx');
		const files = await filesOf(download);
		expect(Buffer.from(await files.get('word/media/image1.png')!.arrayBuffer())).toEqual(PNG);
		expect(files.get('word/media/image2.png')!.size).toBeGreaterThan(1000);
		const xml = await files.get('word/document.xml')!.text();
		expect(xml).toContain('<wp:extent cx="19050" cy="19050"/>');
		expect(xml).not.toContain('flowchart');
	});

	test('a project and everything: one zip with folders, or one PDF', async ({ page }) => {
		const sent = await pdf(page);
		await open(page);
		const project = await addProject(page, 'חנות');
		await store(page, 'אותו שם', ['q', 'one'], { project });
		await store(page, 'אותו שם', ['q', 'two'], { project });
		await store(page, 'בחוץ', ['q', 'three']);
		await go(page, `chat/project/${project}`);
		await page.locator('[data-export-project]').click();
		await expect(sheet(page)).toHaveAccessibleName('ייצוא הפרויקט');
		await expect(sheet(page)).toContainText('2 שיחות');
		await format(page, 'Markdown').click();
		const small = await save(page);
		expect(small.suggestedFilename()).toBe('חנות.zip');
		expect([...(await filesOf(small)).keys()]).toEqual(['אותו שם.md', 'אותו שם (2).md']);
		await go(page, 'settings/privacy');
		await page.locator('[data-export-all]').click();
		await expect(sheet(page)).toHaveAccessibleName('ייצוא כל השיחות');
		await format(page, 'Word').click();
		const all = await save(page);
		expect(all.suggestedFilename()).toMatch(/^שיחות Spark Edge \d{4}-\d\d-\d\d\.zip$/);
		expect([...(await filesOf(all)).keys()].sort()).toEqual(['בחוץ.docx', 'חנות/אותו שם (2).docx', 'חנות/אותו שם.docx']);
		await page.locator('[data-export-all]').click();
		await button(page).click();
		await expect(toast(page).last()).toContainText('3 שיחות נשמרו');
		await expect.poll(() => sent.length).toBe(1);
		expect(sent[0]!.html.match(/<article class="conv"/g)).toHaveLength(3);
	});

	test('a long export stops, and the sheet stays', async ({ page }) => {
		const sent = await pdf(page, 'never');
		await open(page);
		await store(page, 'ארוכה', ['q', 'a']);
		await menuOf(page, 'ארוכה');
		await page.getByRole('menuitem', { name: 'ייצוא' }).click();
		await button(page).click();
		await expect(sheet(page)).toContainText('כותב את הקובץ...');
		await expect.poll(() => sent.length).toBe(1);
		const ended = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/api/export/pdf'));
		await sheet(page).getByRole('button', { name: 'עצירה' }).click();
		await ended;
		await expect(button(page)).toBeEnabled();
		await expect(toast(page)).toHaveCount(0);
	});

	test('a computer that cannot make a PDF opens the print window', async ({ page }) => {
		await pdf(page, 'unavailable');
		await open(page, { locale: 'en' });
		await store(page, 'Talk', ['q', 'a']);
		await page.locator('.conv-row').first().hover();
		await page.locator('.conv-row').first().getByRole('button').last().click();
		await page.getByRole('menuitem', { name: 'Export' }).click();
		await page.locator('[data-export-go]').click();
		await expect(toast(page)).toContainText('Save as PDF');
	});
});
