// Wave UI-5: the Tools screen (MCP servers, built-in tools, behavior) and the export and import of conversations in
// Settings > Privacy, against tools-server.mjs and chat-server.mjs.
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { axe, openApp, pushLive, said } from './helpers';
import { answers, cards, chatState, filesServer, open, send, toast, toolState, turns } from './tools-helpers';

const card = (page: Page, name: string) => page.locator('[data-server]').filter({ has: page.getByRole('heading', { name }) });

const servers = [
	filesServer,
	{ name: 'Web search', kind: 'http', url: 'http://127.0.0.1:8080/mcp', status: 'error', reason: 'refused', detail: 'connect ECONNREFUSED 127.0.0.1:8080', attempted: Date.now() - 65_000 },
	{ name: 'SQLite', command: 'uvx mcp-server-sqlite --db-path D:\\data\\shop.db', enabled: false }
];

async function saved(page: Page) {
	return ((await (await page.request.get('/api/ui-preferences')).json()) as { values: { tools?: Record<string, Record<string, unknown>> } }).values.tools ?? {};
}

test.describe('MCP servers', () => {
	test('each server shows its state, its tools and what went wrong', async ({ page }) => {
		await open(page, 'tools/servers', { servers });
		await expect(page.getByRole('tab', { name: /שרתי MCP/ }).locator('.count')).toHaveText('3');
		const files = card(page, 'filesystem');
		await expect(files.getByRole('status')).toHaveText('מחובר · 3 כלים');
		await expect(files.locator('.srv-body')).toBeHidden();
		await files.getByRole('button', { name: 'הצגת הכלים של filesystem' }).click();
		await expect(files.locator('[data-tool="move_file"]')).toContainText('משנה קבצים');
		await expect(files.locator('.srv-foot')).toContainText('משאבים: 1');
		const web = card(page, 'Web search');
		await expect(web.getByRole('status')).toHaveText('לא עונה');
		// A server that does not answer is open, with the reason in plain words and the exact text of the system.
		await expect(web.locator('.srv-err')).toContainText('השרת לא עונה בכתובת הזו');
		await expect(web.locator('.srv-err')).toContainText('ניסיון אחרון: לפני דקה.');
		await expect(web.locator('.srv-err')).toContainText('ECONNREFUSED');
		await expect(card(page, 'SQLite').getByRole('status')).toHaveText('כבוי');
		expect(await axe(page)).toEqual([]);
	});

	test('the permission of a tool, the switch, refresh and the log', async ({ page }) => {
		await open(page, 'tools/servers', { servers });
		const files = card(page, 'filesystem');
		await files.getByRole('button', { name: 'הצגת הכלים של filesystem' }).click();
		await files.getByRole('radiogroup', { name: 'הרשאה לMove a file' }).or(files.getByRole('group', { name: 'הרשאה לMove a file' })).getByText('תמיד').click();
		await expect.poll(async () => (await toolState(page)).servers[0]?.tools.find((tool) => tool.name === 'move_file')?.permission).toBe('always');
		// The general rule still asks about a tool that changes files, and the card says so.
		await expect(files).toContainText('גם עם "תמיד", כלי שמשנה משהו מבקש אישור');

		await card(page, 'SQLite').getByRole('switch').click();
		await expect(card(page, 'SQLite').getByRole('status')).toHaveText('מחובר · 0 כלים');
		await card(page, 'Web search').getByRole('button', { name: 'ניסיון חוזר' }).click();
		await expect(card(page, 'Web search').getByRole('status')).toContainText('מחובר');

		await files.getByRole('button', { name: 'יומן החיבור' }).click();
		const log = page.getByRole('dialog', { name: 'יומן החיבור · filesystem' });
		await expect(log).toContainText('npx: starting the server');
		expect(await axe(page)).toEqual([]);
	});

	test('a deleted server comes back with undo', async ({ page }) => {
		await open(page, 'tools/servers', { servers });
		await card(page, 'SQLite').getByRole('button', { name: 'עוד פעולות על SQLite' }).click();
		await page.getByRole('menuitem', { name: 'מחיקת השרת' }).click();
		await expect(card(page, 'SQLite')).toHaveCount(0);
		await expect(toast(page)).toContainText('השרת SQLite נמחק.');
		await toast(page).getByRole('button', { name: 'ביטול' }).click();
		await expect(card(page, 'SQLite')).toHaveCount(1);
	});

	test('adds a local server after a test, and edits it without showing its secrets', async ({ page }) => {
		await open(page, 'tools/servers', { servers: [] });
		await expect(page.getByRole('heading', { name: 'עוד אין שרתי MCP' })).toBeVisible();
		await page.getByRole('button', { name: 'הוספת שרת MCP' }).click();
		const sheet = page.getByRole('dialog', { name: 'הוספת שרת MCP' });
		const add = sheet.getByRole('button', { name: 'הוספה', exact: true });
		await expect(add).toBeDisabled();
		await sheet.getByLabel('שם', { exact: true }).fill('My files');
		await sheet.getByLabel('פקודה', { exact: true }).fill('npx -y server-filesystem D:\\Projects');
		await sheet.getByRole('button', { name: 'הוספת משתנה' }).click();
		await sheet.getByRole('textbox', { name: 'שם המשתנה' }).fill('API_KEY');
		await sheet.getByRole('textbox', { name: 'ערך המשתנה API_KEY' }).fill('not-a-real-key');
		await sheet.getByRole('button', { name: 'בדיקת חיבור' }).click();
		await expect(sheet.locator('.callout.ok')).toContainText('מחובר. נמצאו 4 כלים, שני משאבים והנחיה אחת.');
		expect(await axe(page)).toEqual([]);
		await add.click();
		await expect(said(page)).toContainText('השרת My files נוסף.');
		await card(page, 'My files').getByRole('button', { name: 'הצגת הכלים של My files' }).click();
		await card(page, 'My files').getByRole('button', { name: 'עריכת השרת' }).click();
		const edit = page.getByRole('dialog', { name: 'עריכת My files' });
		await expect(edit.getByRole('textbox', { name: 'ערך המשתנה API_KEY' })).toHaveValue('');
		await expect(edit.getByRole('textbox', { name: 'ערך המשתנה API_KEY' })).toHaveAttribute('placeholder', 'שמור. ריק = בלי שינוי');
		const sent = page.waitForRequest((request) => request.method() === 'PATCH');
		await edit.getByLabel('שם', { exact: true }).fill('Work files');
		await edit.getByRole('button', { name: 'שמירה' }).click();
		// null keeps the saved value on the manager.
		expect(((await sent).postDataJSON() as { environment: unknown }).environment).toEqual({ API_KEY: null });
		await expect(card(page, 'Work files')).toHaveCount(1);
	});

	test('a failed test says why, with what the server wrote', async ({ page }) => {
		await open(page, 'tools/servers', { servers: [] });
		await page.request.post('/api/test/tools', { data: { test: { ok: false, reason: 'missing', detail: "'npx' is not recognized", lines: [{ at: 1, level: 'error', text: 'line one' }] } } });
		await page.getByRole('button', { name: 'הוספת שרת MCP' }).click();
		const sheet = page.getByRole('dialog');
		await sheet.getByLabel('שם', { exact: true }).fill('x');
		await sheet.getByRole('radio', { name: 'כתובת (HTTP)' }).or(sheet.getByRole('button', { name: 'כתובת (HTTP)' })).click();
		await sheet.getByLabel('כתובת', { exact: true }).fill('http://127.0.0.1:9/mcp');
		await sheet.getByLabel('הרשאה (Authorization)').fill('abc');
		await expect(sheet).toContainText('בדרך כלל כתובים כאן Bearer');
		await sheet.getByRole('button', { name: 'בדיקת חיבור' }).click();
		await expect(sheet.locator('.callout.err')).toContainText('התוכנה של השרת לא נמצאה במחשב');
		await expect(sheet.locator('.callout.err')).toContainText("'npx' is not recognized");
	});

	test('pasted JSON fills the form, or adds several servers that stay off', async ({ page }) => {
		await open(page, 'tools/servers', { servers: [] });
		await page.getByRole('button', { name: 'הוספת שרת MCP' }).click();
		const sheet = page.getByRole('dialog');
		await sheet.getByRole('button', { name: 'הדבקת הגדרות JSON' }).click();
		const json = sheet.getByRole('textbox', { name: 'הגדרות JSON' });
		await json.fill('{ "mcpServers": ');
		await expect(sheet).toContainText('זה לא JSON של שרתי MCP');
		await json.fill(JSON.stringify({ mcpServers: { git: { command: 'uvx', args: ['mcp-server-git', '--repository', 'D:\\My Code'] } } }));
		await expect(sheet.getByLabel('שם', { exact: true })).toHaveValue('git');
		await expect(sheet.getByLabel('פקודה', { exact: true })).toHaveValue('uvx mcp-server-git --repository "D:\\My Code"');
		await json.fill(JSON.stringify({ mcpServers: { one: { command: 'a' }, two: { url: 'https://example.com/mcp' } } }));
		await expect(sheet).toContainText('יש כאן 2 שרתים');
		await sheet.getByRole('button', { name: 'הוספה', exact: true }).click();
		await expect(page.locator('[data-server]')).toHaveCount(2);
		await expect(card(page, 'two').getByRole('status')).toHaveText('כבוי');
	});

	test('reads the servers of another program from its file', async ({ page }) => {
		await open(page, 'tools/servers', { servers });
		const file = page.locator('.page-head input[type="file"]');
		await file.setInputFiles({ name: 'mcp.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ mcpServers: { filesystem: { command: 'a' }, memory: { command: 'npx', args: ['mem'] } } })) });
		await expect(toast(page)).toContainText('נוסף שרת אחד מהקובץ mcp.json. הוא כבוי עד שתפעיל אותו. שרת אחד לא נוסף: filesystem.');
		await expect(card(page, 'memory')).toHaveCount(1);
		await file.setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('hello') });
		await expect(toast(page).last()).toContainText('הקובץ notes.json הוא לא קובץ הגדרות של שרתי MCP');
	});
});

test.describe('built-in tools and behavior', () => {
	test('the switches are saved for the manager, and the folder is chosen in Windows', async ({ page }) => {
		await open(page, 'tools/builtin');
		// The search in earlier conversations is on by default (it reads only this computer).
		const search = page.getByRole('switch', { name: 'חיפוש בשיחות הקודמות' });
		await expect(search).toBeChecked();
		await search.click();
		await expect.poll(async () => (await saved(page)).builtin?.conversations).toBe(false);
		await search.click();
		// Back on: the default again, so nothing of its own is kept.
		await expect(search).toBeChecked();
		await expect.poll(async () => (await saved(page)).builtin?.conversations ?? true).toBe(true);
		await expect(page.locator('#tools-panel')).toContainText('עוד לא נבחרה');
		await page.request.post('/api/test/browse', { data: { cancelled: false, path: 'D:\\Projects\\spark-site' } });
		await page.getByRole('button', { name: 'בחירת תיקייה' }).click();
		await expect(page.locator('.mono-in')).toHaveText('D:\\Projects\\spark-site');
		await page.getByRole('switch', { name: 'כתיבה ועריכה של קבצים' }).click();
		await expect.poll(async () => (await saved(page)).folder).toEqual(expect.objectContaining({ path: 'D:\\Projects\\spark-site', write: true }));
		// The numbers and the JSON of developers are not at this level.
		await expect(page.getByText('עומק החיפוש אחרי @')).toHaveCount(0);
		expect(await axe(page)).toEqual([]);
		// The folder was deleted or its drive is not connected.
		await page.request.post('/api/test/tools', { data: { missing: true } });
		await page.reload();
		await expect(page.locator('#tools-panel .callout.err')).toBeVisible();
	});

	test('a custom tool is shown in the chat and does not run', async ({ page }) => {
		await open(page, 'tools/builtin', { level: 'developer' });
		const json = page.getByRole('textbox', { name: 'כלים מותאמים אישית (JSON)' });
		await json.fill('[{');
		await json.blur();
		await expect(page.locator('#tools-panel [role="alert"]')).toBeVisible();
		await json.fill(JSON.stringify([{ type: 'function', function: { name: 'get_weather', parameters: { type: 'object', properties: { city: { type: 'string' } } } } }]));
		await json.blur();
		await expect.poll(async () => String((await saved(page)).custom ?? '')).toContain('get_weather');
		await page.locator('.rail [data-area="chat"]').click();
		await turns(page, { calls: [{ name: 'get_weather', arguments: { city: 'Haifa' } }] });
		await send(page, 'מה מזג האוויר?');
		await expect(cards(page)).toContainText('לא הופעל');
		await expect(answers(page)).toHaveCount(1);
		const { requests } = await chatState(page);
		expect(requests).toHaveLength(1);
		expect(requests[0]?.body.tools?.map((tool) => tool.function.name)).toContain('get_weather');
	});

	test('the behavior of the tools, with numbers inside their limits', async ({ page }) => {
		await open(page, 'tools/behavior');
		const rounds = page.getByRole('spinbutton', { name: 'מספר סבבי כלים' }).or(page.getByRole('textbox', { name: 'מספר סבבי כלים' }));
		// No limit by default: the field is empty and says so.
		await expect(rounds).toHaveValue('');
		await expect(rounds).toHaveAttribute('placeholder', 'ללא הגבלה');
		// A number outside the limits goes back to the saved one.
		await rounds.fill('500');
		await rounds.blur();
		await expect(rounds).toHaveValue('');
		await rounds.fill('25');
		await rounds.blur();
		await expect.poll(async () => (await saved(page)).behavior?.max_rounds).toBe(25);
		await page.getByRole('switch', { name: 'שרתי MCP בשיחות' }).click();
		expect(await axe(page)).toEqual([]);
		await page.getByRole('tab', { name: /שרתי MCP/ }).click();
		// The general switch turned every server off with it, and a server that turns on turns it on again.
		const server = page.getByRole('switch', { name: /filesystem/ });
		await expect(server).not.toBeChecked();
		await expect.poll(async () => (await toolState(page)).servers[0]?.enabled).toBe(false);
		await page.locator('.rail [data-area="chat"]').click();
		// Reading files, the computer, search in conversations, JavaScript and math; no MCP.
		const chip = page.getByRole('button', { name: /^כלים:/ });
		await expect(chip).toHaveText('כלים: 5');
		await chip.click();
		await page.getByRole('dialog', { name: 'הכלים שהמודל מקבל' }).getByRole('switch', { name: 'filesystem' }).click();
		await expect(chip).toHaveText('כלים: 6');
		await expect.poll(async () => (await saved(page)).behavior?.mcp).toBe(true);
	});

	test('the arrows move between the tabs, and the dark theme is readable', async ({ page }) => {
		await open(page, 'tools/servers', { servers, theme: 'dark', level: 'developer' });
		// The order: built-in tools, MCP servers, behavior.
		await page.getByRole('tab', { name: /שרתי MCP/ }).focus();
		await page.keyboard.press('ArrowLeft');
		await expect(page.getByRole('tab', { name: 'התנהגות' })).toBeFocused();
		await expect(page).toHaveURL(/#\/tools\/behavior$/);
		expect(await axe(page)).toEqual([]);
		await page.keyboard.press('ArrowLeft');
		await expect(page.getByRole('tab', { name: 'כלים מובנים' })).toBeFocused();
		await expect(page).toHaveURL(/#\/tools$/);
		expect(await axe(page)).toEqual([]);
		await page.keyboard.press('ArrowLeft');
		await expect(page.getByRole('tab', { name: /שרתי MCP/ })).toBeFocused();
		await expect(page.locator('[data-server]')).toHaveCount(3);
		expect(await axe(page)).toEqual([]);
	});

	test('the tool content can stay open, with the numbers of each round', async ({ page }) => {
		await open(page, 'chat', { theme: 'dark', tools: { behavior: { show_content: true, round_stats: true } } });
		await turns(page, { calls: [{ name: 'computer_status' }] }, { reply: 'סיימתי.' });
		await send(page, 'בדוק');
		await expect(answers(page)).toContainText('סיימתי.');
		await expect(page.locator('.tool-body')).toBeVisible();
		await expect(answers(page)).toContainText('סבב 1');
		expect(await axe(page)).toEqual([]);
	});
});

// A conversation with an attached text file, as the chat stores it.
async function conversation(page: Page, name: string, at: number) {
	const file = (await (await page.request.post('/api/attachments', { data: Buffer.from(`file of ${name}`), headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'a.txt' } })).json()) as { id: string };
	const messages = [
		{ id: `u${at}`, parent: null, children: [`a${at}`], role: 'user', content: `question ${name}`, created_at: at, extra: [{ type: 'text', name: 'a.txt', size: 10, mime: 'text/plain', attachment: file.id }] },
		{ id: `a${at}`, parent: `u${at}`, children: [], role: 'assistant', content: `answer ${name}`, created_at: at, finish: 'stop' }
	];
	const response = await page.request.post('/api/conversations', { data: { name, messages, current: `a${at}`, settings: {}, created_at: at, updated_at: at } });
	return ((await response.json()) as { id: string }).id;
}

// A zip with one packed file in it, as the old interface makes when several conversations are exported.
function zip(name: string, text: string): Buffer {
	const title = Buffer.from(name);
	const data = Buffer.from(text);
	const packed = deflateRawSync(data);
	const local = Buffer.alloc(30);
	local.writeUInt32LE(0x04034b50, 0);
	local.writeUInt16LE(8, 8);
	local.writeUInt32LE(packed.length, 18);
	local.writeUInt32LE(data.length, 22);
	local.writeUInt16LE(title.length, 26);
	const central = Buffer.alloc(46);
	central.writeUInt32LE(0x02014b50, 0);
	central.writeUInt16LE(8, 10);
	central.writeUInt32LE(packed.length, 20);
	central.writeUInt32LE(data.length, 24);
	central.writeUInt16LE(title.length, 28);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(1, 8);
	end.writeUInt16LE(1, 10);
	end.writeUInt32LE(central.length + title.length, 12);
	end.writeUInt32LE(local.length + title.length + packed.length, 16);
	return Buffer.concat([local, title, packed, central, title, end]);
}

test.describe('export and import of conversations', () => {
	test('the chosen conversations go to one file with their attachments, and come back from it', async ({ page }) => {
		await openApp(page, 'settings/privacy');
		const now = Date.now();
		for (const [index, name] of ['first', 'second', 'third'].entries()) await conversation(page, name, now - index * 1000);
		await page.reload();
		const row = page.locator('.srow').filter({ hasText: 'ייצוא וייבוא של שיחות' });
		await row.getByRole('button', { name: 'ייצוא', exact: true }).click();
		const sheet = page.getByRole('dialog', { name: 'ייצוא שיחות' });
		await expect(sheet.locator('.list input')).toHaveCount(3);
		await expect(sheet.getByRole('status')).toHaveText('נבחרו 3 שיחות');
		await sheet.getByRole('checkbox', { name: /second/ }).uncheck();
		await expect(sheet.getByRole('status')).toHaveText('נבחרו 2 שיחות');
		expect(await axe(page)).toEqual([]);
		const waiting = page.waitForEvent('download');
		await sheet.getByRole('button', { name: 'ייצוא' }).click();
		const path = await (await waiting).path();
		const text = readFileSync(path, 'utf8');
		expect(text.split('\n').filter(Boolean).map((line) => (JSON.parse(line) as { type: string }).type)).toEqual(['spark-edge-conversations', 'file', 'conversation', 'file', 'conversation']);
		await expect(toast(page)).toContainText('2 שיחות נשמרו בקובץ spark-edge-conversations-');

		// One of them is deleted, and the other is still in the list: it comes in as a copy.
		const before = (await chatState(page)).conversations;
		await page.request.delete(`/api/conversations/${before.find((item) => item.name === 'first')?.id}?permanent=1`);
		await page.locator('input[data-import]').setInputFiles({ name: 'backup.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from(text) });
		const choose = page.getByRole('dialog', { name: 'ייבוא שיחות' });
		await expect(choose.locator('.list')).toContainText('כבר ברשימה, תתווסף כעותק');
		await choose.getByRole('button', { name: 'ייבוא' }).click();
		await expect(toast(page).last()).toContainText('2 שיחות נוספו לרשימה.');
		const after = (await chatState(page)).conversations;
		expect(after.map((item) => item.name).sort()).toEqual(['first', 'second', 'third', 'third']);
		const file = after.find((item) => item.name === 'first')?.messages[0]?.extra?.[0]?.attachment;
		expect(await (await page.request.get(`/api/attachments/${file}`)).text()).toBe('file of first');
	});

	test('files of the llama.cpp interface are read too, also in a zip', async ({ page }) => {
		await openApp(page, 'settings/privacy');
		const lines = [
			{ harness: 'llama.app', type: 'session', id: 'old-1', name: 'From llama.cpp', lastModified: 1_750_000_000_000, currNode: 'm2' },
			{ type: 'message', message: { id: 'm0', convId: 'old-1', type: 'root', role: 'system', content: '', parent: null, children: ['m1'], timestamp: 1 } },
			{ type: 'message', message: { id: 'm1', convId: 'old-1', type: 'text', role: 'user', content: 'hello there', parent: 'm0', children: ['m2'], timestamp: 2 } },
			{ type: 'message', message: { id: 'm2', convId: 'old-1', type: 'text', role: 'assistant', content: 'hi', parent: 'm1', children: [], timestamp: 3, toolCalls: [{ id: 'c1', type: 'function', function: { name: 'x', arguments: '{}' } }] } }
		]
			.map((line) => JSON.stringify(line))
			.join('\n');
		const input = page.locator('input[data-import]');
		const sheet = page.getByRole('dialog', { name: 'ייבוא שיחות' });
		for (const file of [
			{ name: 'session.jsonl', mimeType: '', buffer: Buffer.from(lines) },
			{ name: 'all.zip', mimeType: 'application/zip', buffer: zip('old-1.jsonl', lines) },
			{ name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([{ conv: { id: 'old-1', name: 'From llama.cpp', lastModified: 5, currNode: 'm1' }, messages: [{ id: 'm1', convId: 'old-1', type: 'text', role: 'user', content: 'hello there', parent: null, children: [], timestamp: 2 }] }])) }
		]) {
			await input.setInputFiles(file);
			await expect(sheet.locator('.list')).toContainText('From llama.cpp');
			await sheet.getByRole('button', { name: 'ייבוא' }).click();
			await expect(sheet).toHaveCount(0);
		}
		const { conversations } = await chatState(page);
		expect(conversations).toHaveLength(3);
		expect(new Set(conversations.map((item) => item.id)).size).toBe(3);
		expect(conversations.every((item) => item.messages[0]?.content === 'hello there')).toBe(true);
		await input.setInputFiles({ name: 'cat.png', mimeType: 'image/png', buffer: Buffer.from([1, 2, 3, 4, 5]) });
		await expect(toast(page).last()).toContainText('הקובץ cat.png הוא לא קובץ של שיחות');
	});

	test('the panel is readable in both themes', async ({ page }) => {
		for (const theme of ['light', 'dark'] as const) {
			await openApp(page, 'settings/privacy', { theme });
			await page.reload();
			await expect(page.locator('[data-panel="privacy"]')).toContainText('הכול נשאר במחשב שלך.');
			expect(await axe(page)).toEqual([]);
		}
	});
});

test('a change of the servers in another window shows here', async ({ page }) => {
	await open(page, 'tools/servers', { servers });
	await expect(page.locator('[data-server]')).toHaveCount(3);
	await page.request.post('/api/test/tools', { data: { servers: [filesServer] } });
	await expect(page.locator('[data-server]')).toHaveCount(1);
	await pushLive(page, {});
});

test('remote MCP validates pasted HTTP and HTTPS addresses, and resets the input on cancel', async ({ page }) => {
	await open(page, 'tools/servers', { servers: [], fresh: true, locale: 'en' });
	const add = page.getByRole('button', { name: 'Add MCP server' });
	await add.click();
	const sheet = page.getByRole('dialog');
	const remote = sheet.getByText('Address (HTTP)', { exact: true });
	await remote.click();
	const url = sheet.getByRole('textbox', { name: 'Address', exact: true });
	await expect(url).toHaveValue('');
	await expect(url).toHaveAttribute('placeholder', 'https://example.com/mcp');
	await sheet.getByRole('textbox', { name: 'Name', exact: true }).fill('Remote fixture');
	const testConnection = sheet.getByRole('button', { name: /test connection/i });
	for (const invalid of ['https://', 'http:///mcp', 'https://example.com/a b', 'https://example.com:bad/mcp']) {
		await url.fill(invalid);
		await expect(url).toHaveAttribute('aria-invalid', 'true');
		await expect(testConnection).toBeDisabled();
	}
	for (const valid of ['  http://127.0.0.1:8123/mcp?client=spark  ', 'https://example.com/path/mcp?client=spark&mode=chat']) {
		await url.fill(valid);
		await expect(testConnection).toBeEnabled();
	}
	await sheet.getByRole('button', { name: 'Cancel' }).click();
	await add.click();
	await remote.click();
	await expect(url).toHaveValue('');
	const address = 'https://example.com/custom/mcp?client=spark&mode=chat';
	await sheet.getByRole('textbox', { name: 'Name', exact: true }).fill('Remote fixture');
	await url.fill(address);
	await sheet.getByRole('button', { name: 'Add', exact: true }).click();
	const server = card(page, 'Remote fixture');
	await server.getByRole('button', { name: 'Show the tools of Remote fixture' }).click();
	await server.getByRole('button', { name: 'Edit the server' }).click();
	await expect(url).toHaveValue(address);
});
