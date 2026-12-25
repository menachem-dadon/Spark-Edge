// Wave UI-6: the Agents screen and the sheet that connects an agent, against agents-server.mjs.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { callsTo, connections, fits, manager, narrow, open, toast } from './agents-helpers';
import { axe, said } from './helpers';

const card = (page: Page, id: string) => page.locator(`.acard[data-agent="${id}"]`);
const sheet = (page: Page) => page.getByRole('dialog');
const step = (page: Page, id: string) => sheet(page).locator(`[data-step="${id}"]`);

test.describe('the list of agents', () => {
	test('each agent shows its version, its support and the one thing that works for it', async ({ page }) => {
		await open(page, 'agents', { manager: { connections } });
		await expect(card(page, 'claude-code')).toContainText('מותקן · גרסה 2.1.3');
		await expect(card(page, 'claude-code')).toContainText('ניסיוני');
		await expect(card(page, 'claude-code')).toContainText('נשמר עבור Qwen4-35B-A3B');
		await expect(card(page, 'continue')).toContainText('תוסף ל-VS Code');
		await expect(card(page, 'continue').getByRole('button', { name: /ייצוא הגדרות/ })).toHaveText('ייצוא הגדרות');
		// An agent that is not installed leads to its own site, in the browser of the computer.
		const install = card(page, 'opencode').getByRole('link', { name: 'הוראות התקנה של OpenCode' });
		await expect(install).toHaveAttribute('href', 'https://example.com/opencode');
		await expect(install).toHaveAttribute('target', '_blank');
		await expect(card(page, 'opencode').getByRole('button', { name: 'ייצוא הגדרות ל-OpenCode' })).toBeVisible();
		expect(await axe(page)).toEqual([]);

		await card(page, 'codex-desktop').getByRole('button', { name: /פרטי החיבור/ }).click();
		await expect(sheet(page)).toBeVisible();
		await expect(sheet(page).getByLabel('נתיב לקובץ התוכנית')).toBeVisible();
	});

	test('a new check finds an agent that was installed now', async ({ page }) => {
		await open(page, 'agents');
		await expect(card(page, 'opencode')).toContainText('לא זוהה');
		await page.request.post('/api/test/agents', { data: { connectors: { opencode: { installed: true, version: '1.0.4', launch_supported: true } } } });
		await page.getByRole('button', { name: 'בדיקה מחדש' }).click();
		await expect(toast(page)).toContainText('נבדק מחדש: 5 סוכנים מותקנים במחשב.');
		await expect(card(page, 'opencode')).toContainText('מותקן · גרסה 1.0.4');
		await expect(card(page, 'opencode').getByRole('button', { name: 'חיבור OpenCode' })).toBeVisible();
	});
});

test.describe('connecting an agent', () => {
	test('in three steps: a model, a folder, then a real test and the start', async ({ page }) => {
		await open(page, 'agents');
		await card(page, 'codex').getByRole('button', { name: 'חיבור Codex CLI' }).click();
		// The recommended model has tools and a long context.
		await expect(step(page, 'model')).toContainText('Qwen4-35B-A3B · מומלץ לסוכנים');
		await expect(step(page, 'model').locator('.hint')).toContainText('ל-Qwen4-35B-A3B יש את שניהם.');
		await expect(step(page, 'model').locator('.hint')).toContainText('רץ דרך SSD, בכ-3.1 טוקנים לשנייה');
		expect(await axe(page)).toEqual([]);
		await sheet(page).getByRole('button', { name: 'הבא', exact: true }).click();

		const next = sheet(page).getByRole('button', { name: 'הבא', exact: true });
		await expect(next).toBeDisabled();
		await page.request.post('/api/test/browse', { data: { cancelled: false, path: 'D:\\Projects\\api-server' } });
		await sheet(page).getByRole('button', { name: 'בחירה' }).click();
		await expect(sheet(page).getByLabel('תיקיית הפרויקט')).toHaveValue('D:\\Projects\\api-server');
		await sheet(page).getByLabel('ארגומנטים להפעלה').fill('--full-auto');
		expect(await axe(page)).toEqual([]);
		await next.click();

		await expect(step(page, 'end').locator('pre')).toContainText('"model": "qwen4-35b"');
		await sheet(page).getByRole('button', { name: 'launch.cmd' }).click();
		await expect(step(page, 'end').locator('pre')).toContainText('codex --full-auto');
		await sheet(page).getByRole('button', { name: 'בדיקת חיבור' }).click();
		await expect(sheet(page).locator('.callout.ok')).toContainText('המודל ענה תוך 2.1 שניות, וקריאת כלי לדוגמה הצליחה.');
		expect((await callsTo(page, '/api/connections/test'))[0]?.body).toEqual({ connector: 'codex', model_id: 'qwen4-35b' });
		expect(await axe(page)).toEqual([]);

		await sheet(page).getByRole('button', { name: 'שמירה והפעלה' }).click();
		await expect(said(page)).toContainText('Codex CLI נפתח בחלון חדש עם Qwen4-35B-A3B.');
		await expect(sheet(page)).toHaveCount(0);
		const state = await manager(page);
		expect(state.connections).toHaveLength(1);
		expect(state.connections[0]).toMatchObject({ connector: 'codex', model_id: 'qwen4-35b', project_dir: 'D:\\Projects\\api-server', launch_arguments: '--full-auto' });
		await expect(card(page, 'codex')).toContainText('נשמר עבור Qwen4-35B-A3B');
	});

	test('Claude Code needs a yes to an experimental connection', async ({ page }) => {
		await open(page, 'agents');
		await card(page, 'claude-code').getByRole('button', { name: 'חיבור Claude Code', exact: true }).click();
		const next = sheet(page).getByRole('button', { name: 'הבא', exact: true });
		await expect(step(page, 'model')).toContainText('Anthropic לא תומכת רשמית במודלים שאינם Claude');
		await expect(next).toBeDisabled();
		await sheet(page).getByLabel('הבנתי, להמשיך בכל זאת').check();
		await expect(next).toBeEnabled();
	});

	test('a model without tools is told, and the test tells the same', async ({ page }) => {
		await open(page, 'agents', { manager: { test: { ok: true, ms: 900, tool_called: false } } });
		await card(page, 'smartiai').getByRole('button', { name: 'חיבור SmartiAI', exact: true }).click();
		await sheet(page).getByRole('combobox').selectOption({ label: 'Gemma 4 12B' });
		await expect(step(page, 'model').locator('.hint')).toContainText('Gemma 4 12B לא יודע להפעיל כלים');
		// SmartiAI has no project folder, so the next step is the last one.
		await sheet(page).getByRole('button', { name: 'הבא', exact: true }).click();
		await expect(step(page, 'end')).toContainText('הפרטים האלה נכתבים לקובץ ההגדרות של SmartiAI.');
		await sheet(page).getByRole('button', { name: 'בדיקת חיבור' }).click();
		await expect(sheet(page).locator('.outcome')).toContainText('הוא לא הפעיל את הכלי לדוגמה');
		await sheet(page).getByRole('button', { name: 'שמירה', exact: true }).click();
		await expect(said(page)).toContainText('החיבור של SmartiAI נשמר.');
		expect(await callsTo(page, '/api/connections/launch')).toHaveLength(0);
	});

	test('a program that is open keeps its settings, and the sheet says what to do', async ({ page }) => {
		await open(page, 'agents', { manager: { fail: { '/api/connections/configure': { code: 'program-running' } } } });
		await card(page, 'smartiai').getByRole('button', { name: 'חיבור SmartiAI', exact: true }).click();
		await sheet(page).getByRole('button', { name: 'הבא', exact: true }).click();
		await sheet(page).getByRole('button', { name: 'שמירה', exact: true }).click();
		await expect(sheet(page).getByRole('alert')).toContainText('SmartiAI פתוח עכשיו, והוא היה דורס את השינוי.');
		await page.request.post('/api/test/agents', { data: { fail: {} } });
		await sheet(page).getByRole('button', { name: 'שמירה', exact: true }).click();
		await expect(sheet(page)).toHaveCount(0);
	});

	test('settings that were never made block the save', async ({ page }) => {
		await open(page, 'agents', { manager: { fail: { notes: ['settings-missing'] } } });
		await card(page, 'smartiai').getByRole('button', { name: 'חיבור SmartiAI', exact: true }).click();
		await sheet(page).getByRole('button', { name: 'הבא', exact: true }).click();
		await expect(sheet(page).locator('.callout.err')).toContainText('SmartiAI עוד לא נפתח אף פעם במחשב הזה');
		await expect(sheet(page).getByRole('button', { name: 'שמירה', exact: true })).toBeDisabled();
	});

	test('a wrong folder stays in its step', async ({ page }) => {
		await open(page, 'agents', { manager: { fail: { '/api/connections/preview': { code: 'folder-missing' } } } });
		await card(page, 'codex').getByRole('button', { name: 'חיבור Codex CLI', exact: true }).click();
		await sheet(page).getByRole('button', { name: 'הבא', exact: true }).click();
		await sheet(page).getByLabel('תיקיית הפרויקט').fill('D:\\Nowhere');
		await sheet(page).getByRole('button', { name: 'הבא', exact: true }).click();
		await expect(sheet(page).getByRole('alert')).toContainText('התיקייה לא נמצאה.');
		await expect(step(page, 'folder')).toBeVisible();
		await sheet(page).getByRole('button', { name: 'הקודם' }).click();
		await expect(step(page, 'model')).toBeVisible();
	});

	test('a test can be stopped, and a failed one says why', async ({ page }) => {
		await open(page, 'agents', { manager: { test: { ok: true, ms: 1, tool_called: true, delayMs: 20_000 } } });
		await card(page, 'smartiai').getByRole('button', { name: 'חיבור SmartiAI', exact: true }).click();
		await sheet(page).getByRole('button', { name: 'הבא', exact: true }).click();
		await sheet(page).getByRole('button', { name: 'בדיקת חיבור' }).click();
		await expect(sheet(page)).toContainText('שולח שאלה קצרה למודל...');
		await sheet(page).getByRole('button', { name: 'ביטול הבדיקה' }).click();
		await expect(sheet(page).getByRole('button', { name: 'בדיקת חיבור' })).toBeVisible();
		// The manager hears that nobody waits, and stops the model.
		await expect.poll(async () => (await manager(page)).calls.map((call) => call.route)).toContain('test-cancelled');

		await page.request.post('/api/test/agents', { data: { test: { ok: false, ms: 40, tool_called: false, error: { code: 'SE-ENGINE-CRASHED', message: 'The engine stopped' } } } });
		await sheet(page).getByRole('button', { name: 'בדיקת חיבור' }).click();
		await expect(sheet(page).locator('.callout.err')).toContainText('הבדיקה לא הצליחה:');
	});

	test('an export gives the settings file', async ({ page }) => {
		await open(page, 'agents');
		await card(page, 'continue').getByRole('button', { name: 'ייצוא הגדרות ל-Continue', exact: true }).click();
		await expect(sheet(page)).toContainText('ייצוא הגדרות ל-Continue');
		await sheet(page).getByRole('button', { name: 'הבא', exact: true }).click();
		await expect(step(page, 'end')).toContainText('SPARKMOE_API_KEY');
		const download = page.waitForEvent('download');
		await sheet(page).getByRole('button', { name: 'שמירה וייצוא' }).click();
		const file = await download;
		expect(file.suggestedFilename()).toBe('config.yaml');
		expect(readFileSync(await file.path(), 'utf8')).toContain('qwen4-35b');
		await expect(toast(page)).toContainText('קובץ ההגדרות של Continue נשמר בתיקיית ההורדות.');
	});
});

test.describe('saved connections', () => {
	test('run again, change and remove with undo', async ({ page }) => {
		await open(page, 'agents/saved', { manager: { connections } });
		const codex = page.locator('[data-connection="codex"]');
		await expect(page.getByRole('tab', { name: /חיבורים שמורים/ }).locator('.count')).toHaveText('2');
		await expect(codex).toContainText('D:\\Projects\\api-server');
		expect(await axe(page)).toEqual([]);

		await page.getByRole('button', { name: 'הפעלה: Claude Code' }).click();
		await expect(said(page)).toContainText('Claude Code נפתח בחלון חדש עם Qwen4-35B-A3B.');
		expect(await callsTo(page, '/api/connections/launch')).toHaveLength(1);

		await codex.getByRole('button', { name: 'עריכת החיבור של Codex CLI' }).click();
		await expect(step(page, 'model')).toContainText('Gemma 4 12B');
		await sheet(page).getByRole('button', { name: 'הבא', exact: true }).click();
		await expect(sheet(page).getByLabel('תיקיית הפרויקט')).toHaveValue('D:\\Projects\\api-server');
		await page.keyboard.press('Escape');

		await codex.getByRole('button', { name: 'הסרת החיבור של Codex CLI' }).click();
		await expect(codex).toHaveCount(0);
		const removed = toast(page).filter({ hasText: 'החיבור הוסר.' });
		await removed.getByRole('button', { name: 'ביטול' }).click();
		await expect(codex).toHaveCount(1);
		expect((await manager(page)).connections.find((item) => item.connector === 'codex')).toMatchObject({ project_dir: 'D:\\Projects\\api-server', model_id: 'gemma-4-12b' });
	});

	test('a program with the old port gets the new one', async ({ page }) => {
		await open(page, 'agents/saved', { manager: { connections: [{ connector: 'smartiai', model_id: 'qwen4-35b', outdated: true }] } });
		const row = page.locator('[data-connection="smartiai"]');
		await expect(row).toContainText('הכתובת השתנתה');
		await row.getByRole('button', { name: 'עדכון הכתובת אצל SmartiAI' }).click();
		await expect(said(page)).toContainText('הכתובת החדשה נשמרה בהגדרות של SmartiAI.');
		expect((await callsTo(page, '/api/connections/configure'))[0]?.body).toMatchObject({ connector: 'smartiai', model_id: 'qwen4-35b' });
	});

	test('an empty list explains itself', async ({ page }) => {
		await open(page, 'agents/saved');
		await expect(page.getByRole('heading', { name: 'עוד אין חיבורים שמורים' })).toBeVisible();
		await page.keyboard.press('Tab');
		expect(await axe(page)).toEqual([]);
	});
});

test('the screen works in English, in the dark theme and in a narrow window', async ({ page }) => {
	await page.setViewportSize(narrow);
	await open(page, 'agents', { locale: 'en', theme: 'dark', level: 'basic', manager: { connections } });
	await expect(card(page, 'codex')).toContainText('Installed · version 0.98.0');
	expect(await fits(page)).toBe(true);
	expect(await axe(page)).toEqual([]);
	await card(page, 'codex').getByRole('button', { name: 'Connect Codex CLI', exact: true }).click();
	await sheet(page).getByRole('button', { name: 'Next' }).click();
	// The arguments and the files are for people who asked for more details.
	await expect(sheet(page).getByRole('textbox')).toHaveCount(1);
	await sheet(page).getByRole('button', { name: 'Next' }).click();
	await expect(sheet(page).locator('pre')).toHaveCount(0);
	expect(await axe(page)).toEqual([]);
});
