// Wave UI-6: the Server screen (state, addresses, samples, loading, network, keys, exit), against agents-server.mjs.
import { expect, test, type Page } from '@playwright/test';
import { callsTo, fits, manager, narrow, open, requests, toast } from './agents-helpers';
import { axe, pushLive, said } from './helpers';

const row = (page: Page, title: string) => page.locator('.srow').filter({ has: page.getByText(title, { exact: true }) });
const key = { id: 'k1', name: 'Phone', hint: 'sk-spark-...a41f', created_ms: Date.now() - 1000, last_used_ms: Date.now() - 125_000 };

test.describe('the state of the server', () => {
	test('what runs, who is connected and where to go from there', async ({ page }) => {
		await open(page, 'server');
		await expect(page.locator('.card[data-state="ready"]')).toContainText('השרת פועל ומוכן לבקשות');
		await expect(page.locator('.card[data-state="ready"]')).toContainText('פועל כבר 3 שעות ו-12 דקות');
		await expect(page.locator('[data-stat="active"]')).toHaveText('1');
		await expect(page.locator('[data-stat="loaded"]')).toHaveText('2 מתוך 3');
		await expect(page.locator('[data-stat="today"]')).toHaveText('148');
		const clients = page.locator('[data-card="clients"]');
		await expect(clients.locator('.client').first()).toContainText('Claude Code');
		await expect(clients.locator('.client').first()).toContainText('כותב תשובה · Qwen4-35B-A3B');
		await expect(clients.locator('.client').last()).toContainText('ממתין');
		expect(await axe(page)).toEqual([]);
		await clients.getByRole('button', { name: 'לכל הבקשות' }).click();
		await expect(page).toHaveURL(/#\/activity\/requests$/);
	});

	test('a stop waits for the running answers, and the user can cancel or not wait', async ({ page }) => {
		await open(page, 'server');
		const stop = page.getByRole('button', { name: 'עצירה', exact: true });
		const waiting = page.locator('.card[data-state="draining"]');
		await stop.click();
		await expect(waiting).toContainText('מחכה לסיום הבקשות הפעילות');
		await expect(waiting).toContainText(/נשארו בקשה אחת\. אם הן לא יסתיימו תוך \d+ שניות, הן ייקטעו\./);
		expect((await callsTo(page, '/api/stop')).at(-1)?.body).toEqual({ wait_seconds: 30 });
		await expect(stop).toBeDisabled();
		expect(await axe(page)).toEqual([]);
		await waiting.getByRole('button', { name: 'ביטול' }).click();
		await expect(toast(page)).toContainText('בוטל. השרת ממשיך לפעול.');
		await expect(page.locator('.card[data-state="ready"]')).toBeVisible();
		await stop.click();
		await waiting.getByRole('button', { name: 'לעצור עכשיו' }).click();
		await expect(page.locator('.card[data-state="stopped"]')).toBeVisible();
	});

	test('a stop that waits ends with the last answer, and the server starts again', async ({ page }) => {
		await open(page, 'server');
		await page.getByRole('button', { name: 'עצירה', exact: true }).click();
		await expect(page.locator('.card[data-state="draining"]')).toBeVisible();
		await page.request.post('/api/test/agents', { data: { active: [], connected: [] } });
		await expect(page.locator('.card[data-state="stopped"]')).toContainText('הבקשה הבאה, מהשיחה או מתוכנה מחוברת, תפעיל אותו שוב.');
		await expect(page.locator('[data-card="clients"]')).toContainText('עוד אף תוכנה לא ביקשה תשובה.');
		expect(await axe(page)).toEqual([]);
		await page.getByRole('main').getByRole('button', { name: 'הפעלה', exact: true }).click();
		await expect(said(page)).toContainText('מתחיל');
	});

	test('a crashed server comes back by itself, and after three crashes it waits for the user', async ({ page }) => {
		await open(page, 'server', { status: { phase: 'backoff', running: false, server_ready: false, crash_count: 1 } });
		await expect(page.locator('.card[data-state="recovering"]')).toContainText('השרת קרס, ועולה שוב מעצמו');
		const status = await (await page.request.get('/api/status')).json();
		await pushLive(page, { status: { ...status, phase: 'ready', running: true, server_ready: true, crash_count: 2 } });
		await expect(page.locator('.card[data-state="ready"]')).toContainText('השרת קרס פעמיים בעשר הדקות האחרונות, ועלה שוב מעצמו.');
		await pushLive(page, { status: { ...status, phase: 'safe_mode', running: false, server_ready: false, crash_count: 3, last_error: 'out of memory' } });
		const card = page.locator('.card[data-state="safe"]');
		await expect(card).toContainText('השרת קרס שלוש פעמים ומחכה להפעלה');
		await expect(card).toContainText('out of memory');
		expect(await axe(page)).toEqual([]);
		await card.getByRole('button', { name: 'הפעלה', exact: true }).click();
		await expect(said(page)).toContainText('מתחיל');
		// It is up before it stops again, else the start would end after the push.
		await expect(page.locator('.card[data-state="ready"]')).toBeVisible();
		await pushLive(page, { status: { ...status, phase: 'safe_mode', running: false, server_ready: false, crash_count: 3 } });
		await card.getByRole('link', { name: 'לפתוח את היומן' }).click();
		await expect(page).toHaveURL(/#\/activity\/logs$/);
	});

	test('a crash shows what the engine said', async ({ page }) => {
		await open(page, 'server', { status: { phase: 'exited', running: false, server_ready: false, last_error: 'failed to open the model file' } });
		await expect(page.locator('.card[data-state="exited"]')).toContainText('השרת נעצר בגלל תקלה');
		await expect(page.locator('.card[data-state="exited"]')).toContainText('failed to open the model file');
		await expect(page.getByRole('main').getByRole('button', { name: 'הפעלה', exact: true })).toBeVisible();
	});

	test('unloads a model, or all of them', async ({ page }) => {
		await open(page, 'server');
		const loaded = page.locator('[data-card="loaded"]');
		await expect(loaded.locator('.mini-model')).toHaveCount(2);
		await expect(loaded.locator('.mini-model').last()).toContainText('מודל עזר');
		const asked: unknown[] = [];
		page.on('request', (request) => request.url().endsWith('/models/unload') && asked.push(request.postDataJSON()));
		await loaded.getByRole('button', { name: 'פריקת כל המודלים' }).click();
		await expect(said(page)).toContainText('כל המודלים נפרקו מהזיכרון.');
		expect(asked).toEqual([{ model: 'qwen4-35b' }, { model: 'qwen3.5-2b' }]);
	});

	test('the way out asks first, and says that an answer will stop', async ({ page }) => {
		await open(page, 'server');
		await page.locator('[data-card="exit"]').locator('.btn').click();
		const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).and(page.locator('[data-state="open"]'));
		await expect(dialog).toContainText('תשובה שנכתבת עכשיו תיעצר.');
		expect(await axe(page)).toEqual([]);
		await dialog.getByRole('button', { name: 'ביטול' }).click();
		expect(await callsTo(page, '/api/shutdown')).toHaveLength(0);
		await page.locator('[data-card="exit"]').locator('.btn').click();
		await dialog.getByRole('button', { name: 'יציאה מ-Spark Edge' }).click();
		await expect.poll(async () => (await callsTo(page, '/api/shutdown')).length).toBe(1);
	});
});

test.describe('addresses and samples', () => {
	test.use({ permissions: ['clipboard-read', 'clipboard-write'] });
	const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

	test('are copied whole, and follow the language and the loaded model', async ({ page }) => {
		await open(page, 'server');
		const port = new URL(page.url()).port;
		// The button has only an icon, and a check mark takes its place for a moment.
		const copy = page.getByRole('button', { name: 'העתקת הכתובת: Anthropic' });
		await expect(copy).toHaveText('');
		const icon = () => copy.locator('svg').evaluateAll((all) => all.map((svg) => svg.innerHTML).join());
		const before = await icon();
		await copy.click();
		await expect.poll(icon).not.toContain(before);
		await expect(page.locator('.ep [role="status"]').filter({ hasText: 'הכתובת הועתקה: Anthropic.' })).toHaveCount(1);
		await expect(toast(page)).toHaveCount(0);
		await expect.poll(icon, { timeout: 6000 }).toBe(before);
		expect(await clipboard(page)).toBe(`http://127.0.0.1:${port}`);
		const block = page.locator('.samples .codeblock');
		await expect(block).toContainText(`curl http://127.0.0.1:${port}/v1/chat/completions`);
		await page.locator('.samples').getByText('Python', { exact: true }).click();
		await expect(block).toContainText('"qwen4-35b"');
		await block.getByRole('button', { name: 'העתקה' }).click();
		await expect(said(page)).toContainText('הדוגמה הועתקה.');
		expect((await clipboard(page)).replaceAll('\r\n', '\n')).toBe(await block.locator('pre').innerText());
	});

	test('tell that a key is needed', async ({ page }) => {
		await open(page, 'server', { manager: { access: { keys: [key] } } });
		await expect(page.locator('.samples')).toContainText('Authorization: Bearer');
		await expect(page.locator('.samples')).toContainText('יש מפתחות גישה, ולכן כל תוכנה חייבת לשלוח מפתח.');
	});
});

test.describe('settings', () => {
	test('are saved at once, and a restart is offered when it is needed', async ({ page }) => {
		await open(page, 'server');
		await row(page, 'לטעון מודל אוטומטית לפי בקשה').getByRole('switch').click();
		await expect.poll(async () => (await manager(page)).config.models_autoload).toBe(false);
		const max = row(page, 'מודלים טעונים יחד').getByRole('textbox').or(row(page, 'מודלים טעונים יחד').getByRole('spinbutton'));
		await max.fill('5');
		await max.press('Enter');
		await expect.poll(async () => (await manager(page)).config.models_max).toBe(5);
		const pending = page.locator('.banner.pending');
		await expect(pending).toContainText('ההגדרות נשמרו. הן ייכנסו לתוקף אחרי הפעלה מחדש של השרת.');
		// The bar floats over what scrolls, and at the end of the page it covers nothing.
		await page.locator('.mcol').evaluate((node) => node.scrollTo(0, node.scrollHeight));
		expect(await axe(page)).toEqual([]);
		await pending.getByRole('button', { name: 'החלה והפעלה מחדש' }).click();
		await expect(page.locator('.banner.pending')).toHaveCount(0);
	});

	test('access from away goes through Tailscale, and opens no port to the internet', async ({ page }) => {
		await open(page, 'server');
		const away = page.locator('[data-tailscale]').getByRole('link', { name: 'חיבור מחוץ לבית' });
		await expect(away).toHaveAttribute('href', 'https://tailscale.com/download');
		await away.hover();
		await expect(page.locator('.tip.help')).toContainText('כדי להתחבר מחוץ לבית, התקן Tailscale במחשב ובטלפון.');
		expect(await axe(page)).toEqual([]);
	});

	test('the helper model is chosen from the smallest', async ({ page }) => {
		await open(page, 'server');
		const choice = page.getByRole('combobox', { name: 'מודל עזר לבקשות רקע' });
		await expect(choice.locator('option')).toHaveText(['כבוי: כל בקשה למודל שלה', 'Qwen3.5-2B', 'Gemma 4 12B', 'Qwen4-35B-A3B']);
		await choice.selectOption({ index: 0 });
		await expect.poll(async () => (await manager(page)).config.background_model).toBe('');
	});

	test('a new port tells where the server will be', async ({ page }) => {
		await open(page, 'server');
		// The inner port is for developers.
		await expect(row(page, 'פורט פנימי של המנוע')).toHaveCount(0);
		const port = row(page, 'פורט').getByRole('textbox').or(row(page, 'פורט').getByRole('spinbutton'));
		await port.fill('80');
		await port.press('Enter');
		expect((await manager(page)).config.manager_port).not.toBe(80);
		await port.fill('18099');
		await port.press('Enter');
		await expect(page.locator('.banner.pending')).toContainText('הכתובת תהיה http://127.0.0.1:18099');
	});
});

test.describe('the network and the keys', () => {
	test('a key is shown once, and a canceled one stops at once', async ({ page }) => {
		await open(page, 'server');
		await page.getByRole('button', { name: 'יצירת מפתח' }).click();
		const sheet = page.getByRole('dialog');
		await expect(sheet).toContainText('זה המפתח הראשון.');
		await expect(sheet.getByRole('button', { name: 'יצירה' })).toBeDisabled();
		await sheet.getByLabel('שם המפתח').fill('Phone');
		expect(await axe(page)).toEqual([]);
		await sheet.getByRole('button', { name: 'יצירה' }).click();
		await expect(sheet).toContainText('הוא יוצג רק פעם אחת.');
		await expect(sheet.getByRole('textbox')).toHaveValue(/^sk-spark-[0-9a-f]{20}/);
		await sheet.getByRole('button', { name: 'העתקת המפתח' }).click();
		await expect(said(page)).not.toBeEmpty();
		await expect(toast(page)).toHaveCount(0);
		// A copy that failed has a notice. It is above the sheet and can be pressed, and the sheet stays open.
		await page.evaluate(() => (navigator.clipboard.writeText = () => Promise.reject(new Error('no'))));
		await sheet.getByRole('button', { name: 'העתקת המפתח' }).click();
		await expect(toast(page)).toBeVisible();
		const place = (await toast(page).boundingBox())!;
		const point = { x: place.x + place.width / 2, y: place.y + place.height / 2 };
		expect(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.toast')), point)).toBe(true);
		await page.mouse.click(point.x, point.y);
		await expect(sheet).toBeVisible();
		expect(await axe(page)).toEqual([]);
		await sheet.getByRole('button', { name: 'סיום' }).click();
		await expect(page.locator('.key')).toContainText('Phone');
		await expect(page.locator('.key')).toContainText('עוד לא היה בשימוש');
		// The page keeps only the end of the key.
		expect(await page.content()).not.toContain('0123456789abcdef');

		await page.getByRole('button', { name: 'ביטול המפתח Phone' }).click();
		// The window of the new key can still be on its way out (wave UI-16).
		const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog')).and(page.locator('[data-state="open"]'));
		await expect(dialog).toContainText('זה המפתח האחרון');
		await dialog.getByRole('button', { name: 'להשאיר את המפתח' }).click();
		await expect(page.locator('.key')).toHaveCount(1);
		await page.getByRole('button', { name: 'ביטול המפתח Phone' }).click();
		await dialog.getByRole('button', { name: 'ביטול המפתח' }).click();
		await expect(page.locator('.key')).toHaveCount(0);
		expect((await manager(page)).access.keys).toEqual([]);
	});

	test('the network opens only together with a key', async ({ page }) => {
		await open(page, 'server');
		const lan = row(page, 'גישה ממחשבים אחרים ברשת').getByRole('switch');
		await lan.click();
		const sheet = page.getByRole('dialog');
		await expect(sheet).toContainText('גישה מהרשת עובדת רק עם מפתח.');
		await page.keyboard.press('Escape');
		await expect(lan).not.toBeChecked();
		expect(await callsTo(page, '/api/access/network')).toHaveLength(0);

		await lan.click();
		await sheet.getByLabel('שם המפתח').fill('Phone');
		await sheet.getByLabel('שם המפתח').press('Enter');
		await expect(sheet.getByRole('button', { name: 'סיום' })).toBeVisible();
		await sheet.getByRole('button', { name: 'סיום' }).click();
		await expect(lan).toBeChecked();
		await expect(page.locator('.lan')).toContainText('http://192.168.1.20:');
		expect(await axe(page)).toEqual([]);
		await lan.click();
		await expect(said(page)).toContainText('הגישה מהרשת נסגרה.');
		await expect(page.locator('.lan')).toHaveCount(0);
	});

	test('a blocked port is told, and a used key shows when', async ({ page }) => {
		await open(page, 'server', { manager: { access: { keys: [key], network: { enabled: true, listening: false, urls: [] } } } });
		await expect(page.locator('.lan')).toContainText('אי אפשר לפתוח את הפורט לרשת.');
		await expect(page.locator('.key')).toContainText(/נוצר (היום|אתמול) · בשימוש לפני \d דקות/);
	});
});

test('the screen works in English, in the dark theme and in a narrow window', async ({ page }) => {
	await page.setViewportSize(narrow);
	await open(page, 'server', { locale: 'en', theme: 'dark', level: 'developer', manager: { access: { keys: [key] } } });
	await expect(page.locator('.card[data-state="ready"]')).toContainText('3 hours and 12 minutes');
	await expect(row(page, 'Internal engine port')).toBeVisible();
	expect(await fits(page)).toBe(true);
	expect(await axe(page)).toEqual([]);
	// The list of who is connected follows the live channel.
	await pushLive(page, { requests: { revision: 9, today: 149, active: [], connected: requests().connected.slice(0, 1) } });
	await page.request.post('/api/test/agents', { data: { active: [], connected: requests().connected.slice(0, 1), today: 149 } });
	await expect(page.locator('[data-stat="today"]')).toHaveText('149');
	await expect(page.locator('.client')).toHaveCount(1);
});
