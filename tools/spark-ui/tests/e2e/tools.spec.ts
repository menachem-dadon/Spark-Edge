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
		expect(first?.body.tools?.map((tool) => tool.function.name)).toEqual(['computer_status', 'current_time', 'search_conversations', 'list_directory', 'move_file', 'notify', 'run_javascript', 'symbolic_math']);
		expect(second?.body.tools).toEqual(first?.body.tools);
		const [, asked, result] = second?.body.messages ?? [];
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
		await expect(card.locator('.tool-card code')).toHaveText('a.txt');
		await expect(card.locator('.tool-body')).toContainText('"to": "b.txt"');
		await expect(card.locator('.approve')).toContainText('filesystem');
		// "Always" would not help here: the general rule asks about every change.
		await expect(card.getByRole('button', { name: 'לאשר תמיד' })).toHaveCount(0);
		await expect(page.locator('.gen-status')).toContainText('מחכה לאישור שלך');
		expect((await toolState(page)).calls).toHaveLength(0);
		await card.getByRole('button', { name: 'אישור', exact: true }).click();
		await expect(answers(page)).toContainText('הקובץ הועבר.');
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

	test('a blocked tool and a source that this conversation turned off are not offered', async ({ page }) => {
		const blocked = { ...filesServer, tools: filesServer.tools.map((tool) => (tool.name === 'notify' ? { ...tool, permission: 'block' } : tool)) };
		await open(page, 'chat', { servers: [blocked] });
		const chip = page.getByRole('button', { name: /^כלים:/ });
		await expect(chip).toHaveText('כלים: 7');
		await chip.click();
		const panel = page.getByRole('dialog', { name: 'כלים בשיחה הזו' });
		await expect(panel).toContainText('filesystem');
		await panel.getByRole('switch', { name: 'בדיקה של מצב המחשב' }).click();
		await expect(chip).toHaveText('כלים: 6');
		await page.keyboard.press('Escape');
		await turns(page, { reply: 'שלום' });
		await send(page, 'שלום');
		await expect(answers(page)).toContainText('שלום');
		const { requests } = await chatState(page);
		expect(requests[0]?.body.tools?.map((tool) => tool.function.name)).toEqual(['current_time', 'search_conversations', 'list_directory', 'move_file', 'run_javascript', 'symbolic_math']);
	});

	test('stop ends a tool that runs, and the answer can go on from there', async ({ page }) => {
		await open(page, 'chat', { results: { computer_status: { delayMs: 20_000 } } });
		await turns(page, { calls: [{ name: 'computer_status' }] }, { reply: 'ממשיך בלי הנתון.' });
		await send(page, 'בדוק');
		await expect(cards(page)).toContainText('פועל...');
		await sendButton(page).click();
		await expect(cards(page)).toContainText('נעצר');
		await expect(sendButton(page)).toHaveAccessibleName('שליחה');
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
		const call = { calls: [{ name: 'current_time' }] };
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
		await turns(page, { reply: 'בודק רגע.', calls: [{ name: 'current_time' }] }, { reply: 'השעה עשר.' }, { reply: 'תשובה אחרת.' });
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
		await expect(cards(page)).toContainText('מחכה לאישור שלך');
		await page.waitForTimeout(400);
		await page.reload();
		await expect(cards(page)).toContainText('מחכה לאישור שלך');
		await cards(page).getByRole('button', { name: 'אישור', exact: true }).click();
		await expect(cards(page).last()).toContainText('פועל...');
		await page.waitForTimeout(400);
		await page.reload();
		await expect(answers(page)).toContainText('סיימתי.');
		expect((await toolState(page)).calls.map((call) => call.name)).toEqual(['move_file', 'computer_status']);
	});

	test('a second window cannot write to a conversation that the first one writes', async ({ page, context }) => {
		await open(page, 'chat');
		await turns(page, { calls: [{ name: 'move_file', arguments: { path: 'a.txt' } }] }, { reply: 'סיימתי.' });
		await send(page, 'העבר');
		await expect(cards(page)).toContainText('מחכה לאישור שלך');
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
		await expect(cards(page)).toContainText('מחכה לאישור שלך');
		await page.waitForTimeout(400);
		// A new address in the bar loads the page again.
		await page.goto('/next/#/models');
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
		await expect(sendButton(page)).toBeEnabled();
		await expect(page.locator('.composer')).toContainText('README.md');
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
		await expect(sheet.locator('datalist option')).toHaveCount(1);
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

test.describe('titles by the helper model', () => {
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

	test('without a helper model the title stays the first line of the question', async ({ page }) => {
		await ask(page, '');
		await expect(page.locator('.conv[aria-current="true"]')).toContainText('תכנן לי טיול');
		expect((await chatState(page)).requests.filter((request) => request.background)).toHaveLength(0);
	});
});
