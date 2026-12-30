// Wave UI-5: tools in the chat (calls, approvals, limits, files with "@", prompts with "/") and titles by the helper
// model, against tools-server.mjs and chat-server.mjs.
import { expect, test, type Page } from '@playwright/test';
import { axe } from './helpers';
import { answers, cards, chatState, composer, filesServer, loaded, open, send, sendButton, toast, toolState, turns } from './tools-helpers';

test.describe('tools in an answer', () => {
	test('a tool that only reads runs by itself, and the model answers with its result', async ({ page }) => {
		await open(page, 'chat', { results: { computer_status: { text: '{ "available_gib": 9.4 }', milliseconds: 200 } } });
		await turns(page, { reasoning: 'Let me look.', calls: [{ name: 'computer_status' }] }, { reply: 'יש 9.4GB פנויים.' });
		await send(page, 'כמה זיכרון פנוי?');
		await expect(answers(page)).toHaveCount(1);
		await expect(answers(page)).toContainText('יש 9.4GB פנויים.');
		await expect(cards(page)).toHaveCount(1);
		await expect(cards(page)).toContainText('בדק את מצב המחשב');
		await expect(cards(page)).toContainText('הושלם · 0.2 שנ׳');
		await expect(page.locator('.tool-body')).toBeHidden();
		await page.locator('.tool-card').click();
		await expect(page.locator('.tool-body')).toContainText('"available_gib": 9.4');
		// The second request has the call and its result, and the same tools as the first one.
		const { requests, conversations } = await chatState(page);
		expect(requests).toHaveLength(2);
		const [first, second] = requests;
		expect(first?.body.tools?.map((tool) => tool.function.name)).toEqual(['computer_status', 'search_conversations', 'list_directory', 'move_file', 'notify', 'run_javascript', 'symbolic_math']);
		expect(second?.body.tools).toEqual(first?.body.tools);
		const asked = second?.body.messages.find((message) => message.role === 'assistant');
		const result = second?.body.messages.find((message) => message.role === 'tool');
		expect(asked?.tool_calls?.[0]?.function).toEqual({ name: 'computer_status', arguments: '{}' });
		expect(result).toEqual({ role: 'tool', content: '{ "available_gib": 9.4 }', tool_call_id: asked?.tool_calls?.[0]?.id });
		await expect.poll(async () => (await chatState(page)).conversations[0]?.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
		expect(conversations[0]?.name).toBe('כמה זיכרון פנוי?');
	});

	test('a tool that changes something waits for the user, with what it is about to do', async ({ page }) => {
		await open(page, 'chat');
		await turns(page, { calls: [{ name: 'move_file', arguments: { path: 'a.txt', to: 'b.txt' } }] }, { reply: 'הקובץ הועבר.' });
		await send(page, 'העבר את הקובץ');
		const card = cards(page);
		await expect(card).toContainText('מחכה לאישור שלך');
		await expect(card.locator('.approve')).toBeVisible();
		await expect(card.locator('.tool-card code')).toHaveText('a.txt');
		await expect(card.locator('.tool-body')).toContainText('"to": "b.txt"');
		await expect(card.locator('.approve')).toContainText('filesystem');
		// "Always" would not help here: the general rule asks about every change.
		await expect(card.getByRole('button', { name: 'לאשר תמיד' })).toHaveCount(0);
		await expect(page.locator('.gen-status')).toContainText('מחכה לאישור שלך');
		expect((await toolState(page)).calls).toHaveLength(0);
		await card.getByRole('button', { name: 'אישור', exact: true }).click();
		await expect(answers(page)).toContainText('הקובץ הועבר.');
		// The button went away with the question. The end of the answer gives the focus back to the box.
		await expect(page.locator('textarea[data-composer]')).toBeFocused();
		expect((await toolState(page)).calls).toEqual([expect.objectContaining({ name: 'move_file', approved: true, arguments: { path: 'a.txt', to: 'b.txt' } })]);
	});

	test('a tool the user refused does not run, and the model is told', async ({ page }) => {
		await open(page, 'chat');
		await turns(page, { calls: [{ name: 'move_file', arguments: { path: 'a.txt' } }, { name: 'list_directory', arguments: { path: '.' } }] }, { reply: 'בסדר, לא העברתי.' });
		await send(page, 'העבר את הקובץ');
		await cards(page).first().getByRole('button', { name: 'לא לאשר' }).click();
		await expect(answers(page)).toContainText('בסדר, לא העברתי.');
		await expect(cards(page).first()).toContainText('לא אושר');
		await expect(cards(page).last()).toContainText('הושלם');
		expect((await toolState(page)).calls.map((call) => call.name)).toEqual(['list_directory']);
		const result = (await chatState(page)).requests[1]?.body.messages.filter((message) => message.role === 'tool');
		expect(String(result?.[0]?.content)).toMatch(/did not (allow|approve)|not allowed/i);
	});

	test('"always" is kept on the server, and the next call runs without a question', async ({ page }) => {
		await open(page, 'chat', { tools: { behavior: { approve_changes: false } } });
		await turns(page, { calls: [{ name: 'notify' }, { name: 'notify' }] }, { calls: [{ name: 'notify' }] }, { reply: 'נשלח.' });
		await send(page, 'הודע לי');
		await expect(cards(page)).toHaveCount(2);
		await page.getByRole('button', { name: 'לאשר תמיד' }).first().click();
		await expect(answers(page)).toContainText('נשלח.');
		await expect(cards(page)).toHaveCount(3);
		const after = await toolState(page);
		expect(after.calls).toHaveLength(3);
		expect(after.servers[0]?.tools.find((tool) => tool.name === 'notify')?.permission).toBe('always');
	});

	test('a blocked tool and a source that was turned off are not offered', async ({ page }) => {
		const blocked = { ...filesServer, tools: filesServer.tools.map((tool) => (tool.name === 'notify' ? { ...tool, permission: 'block' } : tool)) };
		await open(page, 'chat', { servers: [blocked] });
		const chip = page.getByRole('button', { name: /^כלים:/ });
		await expect(chip).toHaveText('כלים: 6');
		await chip.click();
		const panel = page.getByRole('dialog', { name: 'הכלים שהמודל מקבל' });
		await expect(panel).toContainText('filesystem');
		await panel.getByRole('switch', { name: 'מצב המחשב והמנוע' }).click();
		await expect(chip).toHaveText('כלים: 5');
		await page.keyboard.press('Escape');
		await turns(page, { reply: 'שלום' });
		await send(page, 'שלום');
		await expect(answers(page)).toContainText('שלום');
		const { requests } = await chatState(page);
		expect(requests[0]?.body.tools?.map((tool) => tool.function.name)).toEqual(['search_conversations', 'list_directory', 'move_file', 'run_javascript', 'symbolic_math']);
	});

	test('stop ends a tool that runs, and the answer can go on from there', async ({ page }) => {
		await open(page, 'chat', { results: { computer_status: { delayMs: 20_000 } } });
		await turns(page, { calls: [{ name: 'computer_status' }] }, { reply: 'ממשיך בלי הנתון.' });
		await send(page, 'בדוק');
		await expect(cards(page)).toContainText('פועל...');
		await expect(page.locator('.gen-status [role="status"]')).toHaveText('מפעיל כלי');
		await sendButton(page).click();
		await expect(cards(page)).toContainText('נעצר');
		await expect(sendButton(page)).toHaveAccessibleName('הקלטת קול');
		await expect.poll(async () => (await toolState(page)).calls[0]?.ended).toBe('cancelled');
		await page.getByRole('button', { name: 'המשך' }).click();
		await expect(answers(page)).toContainText('ממשיך בלי הנתון.');
		await expect(answers(page)).toHaveCount(1);
		expect((await toolState(page)).calls).toHaveLength(1);
	});

	test('errors of a tool, bad arguments and a tool that does not exist go back to the model', async ({ page }) => {
		await open(page, 'chat', { results: { list_directory: { text: 'No such folder', error: true } } });
		await turns(page, { calls: [{ name: 'list_directory', arguments: { path: 'x' } }, { name: 'list_directory', arguments: '{"path": ' }, { name: 'fly' }] }, { reply: 'לא מצאתי את התיקייה.' });
		await send(page, 'מה יש בתיקייה?');
		await expect(answers(page)).toContainText('לא מצאתי את התיקייה.');
		await expect(cards(page)).toHaveText([/נכשל/, /נכשל/, /נכשל/]);
		const { requests } = await chatState(page);
		const results = requests[1]?.body.messages.filter((message) => message.role === 'tool').map((message) => String(message.content));
		expect(results?.[0]).toBe('No such folder');
		expect(results?.[1]).toMatch(/JSON/);
		expect(results?.[2]).toContain('fly');
		// The engine refuses arguments that are not JSON, so they go back empty.
		expect(requests[1]?.body.messages.find((message) => message.role === 'assistant')?.tool_calls?.[1]?.function.arguments).toBe('{}');
	});

	test('after the limit the user chooses: more tools, or an answer now', async ({ page }) => {
		await open(page, 'chat', { tools: { behavior: { max_rounds: 1 } } });
		const call = { calls: [{ name: 'computer_status' }] };
		await turns(page, call, call, call, { reply: 'זה מה שמצאתי.' });
		await send(page, 'המשך לבדוק');
		const limit = page.locator('.limit');
		await expect(limit).toBeVisible();
		expect((await toolState(page)).calls).toHaveLength(1);
		await limit.getByRole('button').first().click();
		await expect.poll(async () => (await toolState(page)).calls.length).toBe(2);
		await expect(limit).toBeVisible();
		await limit.getByRole('button', { name: 'לענות עם מה שיש' }).click();
		await expect(answers(page)).toContainText('זה מה שמצאתי.');
		expect((await toolState(page)).calls).toHaveLength(2);
		const { requests } = await chatState(page);
		expect(requests.at(-1)?.body.tool_choice).toBe('none');
		expect(requests.at(-1)?.body.tools).toEqual(requests[0]?.body.tools);
	});

	test('code runs in the closed box: results, errors and no way out', async ({ page }) => {
		await open(page, 'chat');
		const code = (text: string) => ({ name: 'run_javascript', arguments: { code: text } });
		await turns(
			page,
			{
				calls: [
					code('console.log("sum"); return [1, 2, 3].reduce((a, b) => a + b, 0);'),
					code('return nope.x;'),
					code('try { const r = await fetch("/api/application"); return "open " + r.status; } catch (e) { return "closed"; }'),
					code('return typeof document + typeof localStorage;'),
					{ name: 'symbolic_math', arguments: { expression: 'solve(x^2-5*x+6, x)' } }
				]
			},
			{ reply: 'סיימתי.' }
		);
		await send(page, 'חשב');
		await expect(answers(page)).toContainText('סיימתי.', { timeout: 30_000 });
		const results = (await chatState(page)).requests[1]?.body.messages.filter((message) => message.role === 'tool').map((message) => String(message.content)) ?? [];
		expect(results[0]).toContain('sum');
		expect(results[0]).toContain('6');
		expect(results[1]).toContain('nope is not defined');
		expect(results[2]).toContain('closed');
		expect(results[3]).toContain('undefinedundefined');
		expect(results[4]).toContain('3');
		expect(results[4]).toContain('2');
	});

	test('a new version of an answer replaces all of it', async ({ page }) => {
		await open(page, 'chat');
		await turns(page, { reply: 'בודק רגע.', calls: [{ name: 'computer_status' }] }, { reply: 'השעה עשר.' }, { reply: 'תשובה אחרת.' });
		await send(page, 'מה השעה?');
		await expect(answers(page)).toContainText('השעה עשר.');
		await page.getByRole('button', { name: 'יצירה מחדש' }).click();
		await expect(answers(page)).toContainText('תשובה אחרת.');
		await expect(cards(page)).toHaveCount(0);
		await expect(answers(page)).toContainText('2/2');
		await page.getByRole('button', { name: 'הגרסה הקודמת' }).click();
		await expect(answers(page)).toContainText('השעה עשר.');
		await expect(cards(page)).toHaveCount(1);
	});
});

test.describe('windows', () => {
	test('a reload while a tool waits asks again, and a tool that was running never runs twice', async ({ page }) => {
		await open(page, 'chat', { results: { computer_status: { delayMs: 20_000 } } });
		await turns(page, { calls: [{ name: 'move_file', arguments: { path: 'a.txt' } }] }, { calls: [{ name: 'computer_status' }] }, { reply: 'סיימתי.' });
		await send(page, 'העבר ובדוק');
		await expect(cards(page).locator('.approve')).toBeVisible();
		await page.waitForTimeout(400);
		await page.reload();
		await expect(cards(page).locator('.approve')).toBeVisible();
		await cards(page).getByRole('button', { name: 'אישור', exact: true }).click();
		await expect(page.locator('.gen-status [role="status"]')).toHaveText('מפעיל כלי');
		await page.waitForTimeout(400);
		await page.reload();
		await expect(answers(page)).toContainText('סיימתי.');
		expect((await toolState(page)).calls.map((call) => call.name)).toEqual(['move_file', 'computer_status']);
	});

	test('a second window cannot write to a conversation that the first one writes', async ({ page, context }) => {
		await open(page, 'chat');
		await turns(page, { calls: [{ name: 'move_file', arguments: { path: 'a.txt' } }] }, { reply: 'סיימתי.' });
		await send(page, 'העבר');
		await expect(cards(page).locator('.approve')).toBeVisible();
		const other = await context.newPage();
		await other.goto(page.url());
		await expect(composer(other)).toBeVisible();
		await expect(cards(other)).toHaveCount(1);
		await send(other, 'עוד משהו');
		await expect(toast(other)).toContainText('בחלון אחר');
		await cards(page).getByRole('button', { name: 'אישור', exact: true }).click();
		await expect(answers(page)).toContainText('סיימתי.');
		// The second window shows what the first one saved.
		await expect(answers(other)).toContainText('סיימתי.');
		expect((await toolState(page)).calls).toHaveLength(1);
	});

	test('an approval that waits in another screen shows a message that leads to it', async ({ page }) => {
		await open(page, 'chat');
		await page.request.post('/api/test/chat', { data: { delayMs: 150, turns: [{ reply: 'רגע, אני בודק עכשיו את הקבצים שלך.', calls: [{ name: 'move_file', arguments: { path: 'a.txt' } }] }, { reply: 'סיימתי.' }] } });
		await send(page, 'העבר');
		await expect(page).toHaveURL(/#\/chat\/[0-9a-f]+$/);
		await page.locator('.rail [data-area="models"]').click();
		await expect(toast(page)).toContainText('מחכה לאישור שלך', { timeout: 15_000 });
		await toast(page).getByRole('button', { name: 'מעבר לשיחה' }).click();
		await expect(cards(page).getByRole('button', { name: 'אישור', exact: true })).toBeVisible();
	});

	test('a window that opens on another screen goes on with the answer', async ({ page }) => {
		await open(page, 'chat');
		await turns(page, { calls: [{ name: 'move_file', arguments: { path: 'a.txt' } }] }, { reply: 'סיימתי.' });
		await send(page, 'העבר');
		await expect(cards(page).locator('.approve')).toBeVisible();
		await page.waitForTimeout(400);
		// A new address in the bar loads the page again.
		await page.goto('/#/models');
		await toast(page).getByRole('button', { name: 'מעבר לשיחה' }).click();
		await cards(page).getByRole('button', { name: 'אישור', exact: true }).click();
		await expect(answers(page)).toContainText('סיימתי.');
	});
});

test.describe('the message box', () => {
	const folder = { folder: { path: 'D:\\Projects\\spark-site' } };

	test('"@" finds files of the working folder and attaches the chosen one', async ({ page }) => {
		await open(page, 'chat', { tools: folder });
		await composer(page).pressSequentially('סכם את @re');
		const list = page.getByRole('listbox');
		await expect(list.getByRole('option').first()).toContainText('README.md');
		await composer(page).press('Enter');
		await expect(composer(page)).toHaveValue(/README\.md/);
		// Not the name in the text: the message is sent only after the file itself is here.
		await expect(page.locator('.composer .attach')).toContainText('README.md');
		await turns(page, { reply: 'זה אתר.' });
		await composer(page).press('Enter');
		await expect(answers(page)).toContainText('זה אתר.');
		expect(JSON.stringify((await chatState(page)).requests[0]?.body.messages)).toContain('# Site');
	});

	test('arrows move in the menu and Esc closes it', async ({ page }) => {
		await open(page, 'chat', { tools: folder });
		await composer(page).pressSequentially('@site');
		const options = page.getByRole('option');
		await expect(options.first()).toContainText('site');
		await expect(options.first()).toHaveAttribute('aria-selected', 'true');
		await composer(page).press('ArrowUp');
		await expect(options.last()).toHaveAttribute('aria-selected', 'true');
		expect(await axe(page)).toEqual([]);
		await composer(page).press('Escape');
		await expect(page.getByRole('listbox')).toHaveCount(0);
		await expect(composer(page)).toHaveValue('@site');
	});

	test('without a working folder the menu leads to where it is chosen', async ({ page }) => {
		await open(page, 'chat');
		await composer(page).pressSequentially('@');
		await page.getByRole('option', { name: /תיקיית עבודה/ }).click();
		await expect(page).toHaveURL(/#\/tools\/builtin$/);
	});

	test('"/" puts a prompt of an MCP server in the box, and asks for its values', async ({ page }) => {
		await open(page, 'chat');
		await composer(page).pressSequentially('/su');
		await expect(page.getByRole('option').first()).toContainText('/summary');
		await composer(page).press('Tab');
		await expect(composer(page)).toHaveValue('Prompt summary');
		await composer(page).fill('');
		await composer(page).pressSequentially('/rev');
		await composer(page).press('Enter');
		const sheet = page.getByRole('dialog');
		const insert = sheet.getByRole('button', { name: 'הוספה לתיבת הכתיבה' });
		await expect(insert).toBeDisabled();
		await sheet.getByLabel(/^file/).fill('al');
		// The server knows one value that fits. The arrows choose it, and Escape closes only the list.
		await expect(sheet.getByRole('option')).toHaveCount(1);
		await page.keyboard.press('Escape');
		await expect(sheet.getByRole('option')).toHaveCount(0);
		await expect(sheet).toBeVisible();
		await insert.click();
		await expect(composer(page)).toHaveValue('Prompt review al');
	});

	test('a resource of a server is previewed and attached', async ({ page }) => {
		await open(page, 'chat');
		await page.getByRole('button', { name: 'צירוף לשיחה' }).click();
		await page.getByRole('menuitem', { name: /משאב/ }).click();
		const sheet = page.getByRole('dialog');
		await sheet.getByRole('button', { name: 'תצוגה של README.md' }).click();
		await expect(sheet).toContainText('The text of file:///D:/Projects/README.md');
		expect(await axe(page)).toEqual([]);
		await sheet.getByRole('button', { name: 'צירוף README.md' }).click();
		await expect(sheet).toHaveCount(0);
		await turns(page, { reply: 'קראתי.' });
		await send(page, 'מה כתוב?');
		await expect(answers(page)).toContainText('קראתי.');
		expect(JSON.stringify((await chatState(page)).requests[0]?.body.messages)).toContain('The text of file:///D:/Projects/README.md');
	});
});

test.describe('titles written by a model', () => {
	const status = { running: true, server_ready: true, phase: 'ready', port: 8080, manager_port: 4179, revision: 1, pending: false, active_requests: 0, engine: 'cpu', last_error: '', configuration_warning: '' };

	async function ask(page: Page, helper: string) {
		await open(page, 'chat', { live: { ...loaded, status: { ...status, config: { background_model: helper, models_max: 1, port: 8080 } } } });
		await page.request.post('/api/ui-preferences', { data: { values: { chat: { titleMode: 'helper' } } } });
		await page.request.post('/api/test/chat', { data: { title: '"מסלול בגליל"', turns: [{ reply: 'הנה מסלול.' }] } });
		await send(page, 'תכנן לי טיול של יומיים בצפון');
		await expect(answers(page)).toContainText('הנה מסלול.');
	}

	test('the helper model writes the title after the first answer', async ({ page }) => {
		await ask(page, 'gemma-3-12b');
		await expect(page.locator('.conv[aria-current="true"]')).toContainText('מסלול בגליל');
		const title = (await chatState(page)).requests.find((request) => request.background);
		expect(JSON.stringify(title?.body.messages)).toContain('תכנן לי טיול של יומיים בצפון');
	});

	test('without a helper model the model of the conversation writes it, after the conversation and at low priority (8.3.12)', async ({ page }) => {
		await ask(page, '');
		await expect(page.locator('.conv[aria-current="true"]')).toContainText('מסלול בגליל');
		const { requests } = await chatState(page);
		const answer = requests.find((request) => !request.background);
		const title = requests.find((request) => request.background);
		expect(title?.body.model).toBe('qwen3-30b-a3b');
		// The same messages and tools as the conversation, so the engine reads only the question after them.
		const before = answer?.body.messages ?? [];
		expect(title?.body.messages.slice(0, before.length)).toEqual(before);
		expect(title?.body.messages.at(before.length)).toMatchObject({ role: 'assistant', content: 'הנה מסלול.' });
		expect(String(title?.body.messages.at(-1)?.content)).toMatch(/^Write a short title/);
		expect(title?.body.tools).toEqual(answer?.body.tools);
		expect(title?.body).toMatchObject({ tool_choice: 'none', stream: false });
	});

	test('with "the first line" no model is asked for a title', async ({ page }) => {
		await open(page, 'chat', { live: { ...loaded, status: { ...status, config: { background_model: '', models_max: 1, port: 8080 } } } });
		await turns(page, { reply: 'הנה מסלול.' });
		await send(page, 'תכנן לי טיול של יומיים בצפון');
		await expect(answers(page)).toContainText('הנה מסלול.');
		await expect(page.locator('.conv[aria-current="true"]')).toContainText('תכנן לי טיול');
		expect((await chatState(page)).requests.filter((request) => request.background)).toHaveLength(0);
	});
});

test.describe('global tool settings', () => {
	const prefs = async (page: Page) => ((await (await page.request.get('/api/ui-preferences')).json()) as { values: { tools?: { builtin?: Record<string, unknown>; folder?: Record<string, unknown> } } }).values.tools;
	const conversation = async (page: Page, id: string) => (await chatState(page)).conversations.find((item) => item.id === id) as unknown as { settings: Record<string, unknown> } | undefined;

	test('the switches of the tools button change the Tools screen, and a new conversation gets the same choice', async ({ page }) => {
		await open(page, 'chat');
		const chip = page.getByRole('button', { name: /^כלים:/ });
		await expect(chip).toHaveText('כלים: 6');
		await chip.click();
		const panel = page.getByRole('dialog', { name: 'הכלים שהמודל מקבל' });
		await expect(panel).toContainText('השינויים כאן חלים על כל השיחות, כמו במסך הכלים.');
		// What a tool costs, after the switches.
		await expect(panel.locator('p').last()).toHaveText('כל כלי מוסיף טקסט שהמודל קורא בתחילת השיחה. פחות כלים = התחלה מהירה יותר.');
		await expect(panel.getByRole('switch', { name: 'רק בשיחה הזו' })).toHaveCount(0);
		expect(await axe(page)).toEqual([]);
		// A built-in tool: the choice of every conversation, kept by the manager.
		await panel.getByRole('switch', { name: 'מצב המחשב והמנוע' }).click();
		await expect(chip).toHaveText('כלים: 5');
		await expect(panel.getByRole('switch', { checked: true })).toHaveCount(5);
		await expect.poll(async () => (await prefs(page))?.builtin?.computer).toBe(false);
		// An MCP server: turned off on the manager, and its switch stays to turn it on again.
		await panel.getByRole('switch', { name: 'filesystem' }).click();
		await expect.poll(async () => (await toolState(page)).servers[0]?.enabled).toBe(false);
		await expect(chip).toHaveText('כלים: 4');
		await expect(panel.getByRole('switch', { name: 'filesystem' })).not.toBeChecked();
		await panel.getByRole('switch', { name: 'filesystem' }).click();
		await expect.poll(async () => (await toolState(page)).servers[0]?.enabled).toBe(true);
		await expect(chip).toHaveText('כלים: 5');
		// Each group of folder tools has its own switch, as in the Tools screen.
		await panel.getByRole('switch', { name: 'הרצת פקודות' }).click();
		await expect(chip).toHaveText('כלים: 6');
		await expect.poll(async () => (await prefs(page))?.folder).toMatchObject({ enabled: true, read: true, write: false, shell: true });
		await page.keyboard.press('Escape');
		// The Tools screen shows the same choice.
		await page.locator('.rail [data-area="tools"]').click();
		await page.locator('#tools-tab-builtin').click();
		await expect(page.getByRole('switch', { name: 'מצב המחשב והמנוע' })).not.toBeChecked();
		await expect(page.getByRole('switch', { name: 'הרצת פקודות' })).toBeChecked();
		await page.getByRole('switch', { name: 'כתיבה ועריכה של קבצים' }).click();
		// A new conversation uses the same settings.
		await page.keyboard.press('Control+n');
		await expect(chip).toHaveText('כלים: 7');
		await turns(page, { reply: 'שלום' });
		await send(page, 'שלום');
		await expect(answers(page)).toContainText('שלום');
		const { requests } = await chatState(page);
		expect(requests.at(-1)?.body.tools?.map((tool) => tool.function.name)).not.toContain('computer_status');
	});

	test('the same global settings apply in two open windows, including revoking a pending call', async ({ page, context }) => {
		await open(page, 'chat');
		await turns(page, { calls: [{ name: 'move_file', arguments: { path: 'a.txt' } }] }, { reply: 'השרת כובה.' });
		await send(page, 'העבר את הקובץ');
		await expect(cards(page).first()).toHaveAttribute('data-call', 'approval');
		const settings = await context.newPage();
		await settings.goto('/#/tools/servers');
		await settings.getByRole('switch', { name: /filesystem/ }).click();
		await expect.poll(async () => (await toolState(page)).servers[0]?.enabled).toBe(false);
		await expect(answers(page)).toContainText('השרת כובה.');
		expect((await toolState(page)).calls).toHaveLength(0);
		const { requests } = await chatState(page);
		expect(requests[1]?.body.tools).toEqual(requests[0]?.body.tools);
		await settings.close();
	});

	test('an older chat keeps its blocks until the user accepts global settings', async ({ page }) => {
		await open(page, 'chat');
		const user = { id: 'u1', parent: null, children: ['a1'], role: 'user', content: 'שאלה', created_at: Date.now() };
		const reply = { id: 'a1', parent: 'u1', children: [], role: 'assistant', content: 'תשובה', model: 'qwen3-30b-a3b', created_at: Date.now(), finish: 'stop' };
		const response = await page.request.post('/api/conversations', { data: { name: 'ישנה', model: 'qwen3-30b-a3b', settings: { toolsOff: ['builtin:search_conversations'] }, messages: [user, reply], current: 'a1' } });
		const { id } = (await response.json()) as { id: string };
		await page.goto(`/#/chat/${id}`);
		await expect(page.getByRole('status').filter({ hasText: 'בשיחה הזו נחסמו כלים' })).toBeVisible();
		await turns(page, { reply: 'המשך ראשון' }, { reply: 'המשך שני' });
		await send(page, 'לפני אישור');
		await expect(answers(page).last()).toContainText('המשך ראשון');
		expect((await chatState(page)).requests.at(-1)?.body.tools?.map((tool) => tool.function.name)).not.toContain('search_conversations');
		await page.getByRole('button', { name: 'השתמש בהגדרות הכלים הגלובליות' }).click();
		await expect.poll(async () => (await conversation(page, id))?.settings).toMatchObject({ toolsFollowGlobal: true, toolsOff: ['builtin:search_conversations'] });
		await page.reload();
		await expect(page.getByRole('button', { name: 'השתמש בהגדרות הכלים הגלובליות' })).toHaveCount(0);
		await send(page, 'אחרי אישור');
		await expect(answers(page).last()).toContainText('המשך שני');
		expect((await chatState(page)).requests.at(-1)?.body.tools?.map((tool) => tool.function.name)).toContain('search_conversations');
	});
});

test('a fresh profile sends an attached file without a tool list or MCP discovery', async ({ page }) => {
	const discovery: string[] = [];
	page.on('request', (request) => {
		if (/\/api\/(tools|mcp)$/.test(request.url())) discovery.push(request.url());
	});
	await open(page, 'chat', { fresh: true });
	await page.locator('.composer input[type="file"]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('some notes') });
	await expect(page.locator('.composer .files')).toContainText('notes.txt');
	await turns(page, { reply: 'קראתי.' });
	await send(page, 'מה בקובץ?');
	await expect(answers(page)).toContainText('קראתי.');
	const body = (await chatState(page)).requests.at(-1)?.body;
	expect(body).not.toHaveProperty('tools');
	expect(body).not.toHaveProperty('tool_choice');
	expect(JSON.stringify(body?.messages)).toContain('some notes');
	expect(discovery).toEqual([]);
});
