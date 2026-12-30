// Wave J: the fixes before wave UI-10 (docs/FIXES_PLAN_DEC2026_HE.md). Places that must not move, the message box, the search
// window, the load bar and what is sent to the model.
import { expect, test, type Page } from '@playwright/test';
import { axe, go, openApp, pushLive } from './helpers';
import { answers, chatState, composer, loaded, open, send, sendButton, turns } from './tools-helpers';

const GB = 1024 ** 3;
const HEBREW = /[\u0590-\u05FF]/;
const spot = async (page: Page, selector: string) => {
	const box = (await page.locator(selector).first().boundingBox())!;
	return { x: Math.round(box.x), y: Math.round(box.y) };
};
const script = (page: Page, value: Record<string, unknown>) => page.request.post('/api/test/chat', { data: value });

async function seed(page: Page, content: string, extra: Record<string, unknown> = {}) {
	const now = Date.now();
	const messages = [
		{ id: 'u1', parent: null, children: ['a1'], role: 'user', content: 'שאלה', created_at: now },
		{ id: 'a1', parent: 'u1', children: [], role: 'assistant', content, model: 'qwen3-30b-a3b', created_at: now, finish: 'stop', ...extra }
	];
	const response = await page.request.post('/api/conversations', { data: { name: 'שיחה', model: 'qwen3-30b-a3b', settings: {}, messages, current: 'a1' } });
	return ((await response.json()) as { id: string }).id;
}

test.describe('the head of the chat', () => {
	for (const locale of ['he', 'en'] as const) {
		test(`the buttons of the two sides keep their place, and a new chat is one press away with the list closed (${locale})`, async ({ page }) => {
			await openApp(page, 'chat', { live: loaded, locale, level: 'advanced' });
			await expect(composer(page)).toBeVisible();
			const list = '.chat-head [data-toggle="list"]';
			const settings = '.chat-head [data-toggle="inspector"]';
			const start = { list: await spot(page, list), settings: await spot(page, settings) };
			const head = (await page.locator('.chat-head').boundingBox())!;
			// The two buttons are at the two ends of one head, above the list and the settings.
			for (const place of [start.list, start.settings]) expect(Math.min(place.x - head.x, head.x + head.width - place.x)).toBeLessThan(60);
			expect((await page.locator('.conv-list').boundingBox())!.y).toBeGreaterThanOrEqual(head.y + head.height - 1);
			expect((await page.locator('.inspector').boundingBox())!.y).toBeGreaterThanOrEqual(head.y + head.height - 1);
			const icon = (selector: string) => page.locator(`${selector} svg`).evaluate((svg) => svg.innerHTML);
			const before = [await icon(list), await icon(settings)];
			await expect(page.locator('.chat-head [data-action="new-chat"]')).toHaveCount(0);

			await page.locator(settings).click();
			await page.locator(list).click();
			await expect(page.locator('[data-chat]')).toHaveClass(/list-closed/);
			await expect(page.locator('[data-chat]')).toHaveClass(/insp-closed/);
			await page.waitForTimeout(350);
			expect({ list: await spot(page, list), settings: await spot(page, settings) }).toEqual(start);
			const after = [await icon(list), await icon(settings)];
			expect(after[0]).not.toBe(before[0]);
			expect(after[1]).not.toBe(before[1]);

			// The list is closed, so the button of a new chat is next to its toggle, as an icon without a colored background.
			const id = await seed(page, 'תשובה');
			await go(page, `chat/${id}`);
			await expect(answers(page)).toContainText('תשובה');
			const fresh = page.locator('.chat-head [data-action="new-chat"]');
			await expect(fresh).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
			expect(Math.abs((await spot(page, '.chat-head [data-action="new-chat"]')).x - (await spot(page, list)).x)).toBeLessThan(50);
			expect(await axe(page)).toEqual([]);
			await fresh.click();
			await expect(page).toHaveURL(/#\/chat$/);
			await expect(composer(page)).toBeFocused();
		});
	}

	test('the list of models starts at the left in Hebrew too, with a colored tag for each thing', async ({ page }) => {
		await openApp(page, 'chat', { live: loaded });
		const chip = page.locator('.chat-head .model-chip');
		await expect(chip).toContainText('Qwen3 30B A3B');
		await expect(chip.locator('.mtag')).toHaveCount(0);
		await chip.click();
		const row = page.locator('.menu-item[data-model="qwen3-30b-a3b"]');
		await expect(row).toHaveCSS('direction', 'ltr');
		const x = async (selector: string) => (await row.locator(selector).first().boundingBox())!.x;
		expect(await x('.hex-tile')).toBeLessThan(await x('.nm'));
		expect(await x('.nm')).toBeLessThan(await x('.mtag.quant'));
		await expect(row.locator('.mtag.quant')).toHaveText('Q4_K_M');
		await expect(row.locator('.mtag.tools')).toHaveAttribute('data-tip', /.+/);
		const colors = await row.locator('.mtag').evaluateAll((tags) => tags.map((tag) => getComputedStyle(tag).backgroundColor));
		expect(new Set(colors).size).toBe(colors.length);
	});

	for (const locale of ['he', 'en'] as const) {
		test(`the text of the model button is in its middle, with a model and without one (${locale})`, async ({ page }) => {
			await openApp(page, 'chat', { live: loaded, locale });
			const chip = page.locator('.chat-head .model-chip');
			// How far the middle of the text is from the middle of the button, and whether all of the text shows.
			const look = () => chip.evaluate((button) => {
				const text = button.querySelector('bdi')!;
				const [outer, inner] = [button.getBoundingClientRect(), button.querySelector('.chip-label')!.getBoundingClientRect()];
				return { off: Math.abs(outer.x + outer.width / 2 - inner.x - inner.width / 2), whole: text.scrollWidth <= text.clientWidth, width: Math.round(outer.width) };
			});
			await expect(chip).toContainText('Qwen3 30B A3B');
			const full = await look();
			expect(full.off).toBeLessThan(1);
			expect(full.whole).toBe(true);
			await page.locator('.eject').click();
			await expect(chip).toHaveText(locale === 'he' ? 'אין מודל טעון' : 'No model loaded');
			const empty = await look();
			expect(empty.off).toBeLessThan(1);
			expect(empty).toEqual({ ...full, off: empty.off });
			// A long name keeps the button at its width and is cut inside it.
			await chip.locator('bdi').evaluate((text) => (text.textContent = 'A very long name of a model that has no room in the button'));
			const long = await look();
			expect(long.width).toBe(full.width);
			expect(long.whole).toBe(false);
			expect(long.off).toBeLessThan(1);
		});
	}
});

test.describe('the message box', () => {
	test('the context ring fills with the conversation and does not move when a button joins the row', async ({ page }) => {
		await openApp(page, 'chat', { live: loaded, level: 'advanced' });
		const ring = page.locator('.context-ring');
		await expect(ring).toHaveAttribute('data-share', '0');
		await script(page, { nCtx: 400 });
		const id = await seed(page, 'תשובה', { timings: { predicted_n: 60, predicted_per_second: 5, prompt_n: 100, cache_n: 40 } });
		await page.goto(`/#/chat/${id}`);
		await expect(ring).toHaveAttribute('data-share', '50');
		await expect(ring).toHaveAttribute('data-tip', 'השיחה תופסת 50% מההקשר: 200 מתוך 400 טוקנים');
		const place = await spot(page, '.context-ring');
		await script(page, { reasoning: 'חושב על זה '.repeat(30), delayMs: 80 });
		await composer(page).fill('שאלה');
		await sendButton(page).click();
		const end = page.locator('[data-end-thinking]');
		await expect(end).toBeVisible();
		expect((await spot(page, '.context-ring')).x).toBe(place.x);
		// The button that ends the thinking is an icon as large as the others in the row, right after the thinking level.
		const other = (await page.locator('.composer-row .icon-btn').first().boundingBox())!;
		const box = (await end.boundingBox())!;
		expect([box.width, box.height]).toEqual([other.width, other.height]);
		await expect(end).toHaveAttribute('data-tip', 'סיום החשיבה ומעבר לתשובה');
		await expect(page.locator('.composer-row .chip + [data-end-thinking]')).toHaveCount(1);
		expect(await axe(page)).toEqual([]);
		await sendButton(page).click();
		await expect(end).toHaveCount(0);
	});

	test('while the model thinks, the line shows speed and tokens, and the seconds come only at the end', async ({ page }) => {
		await openApp(page, 'chat', { live: { ...loaded, metrics: { models: { 'qwen3-30b-a3b': { generating: true, tokens_per_second: 3.1, prompt_tokens_per_second: 40, engine: true } }, memory: { total_bytes: 16 * GB, available_bytes: 5 * GB } } } });
		await expect(composer(page)).toBeVisible();
		await script(page, { reasoning: 'חושב על זה '.repeat(12), delayMs: 60 });
		await send(page, 'שאלה');
		await expect(page.locator('.gen-status')).toContainText(/חושב.*3\.1 טוקנים לשנייה.*\d+ טוקנים/);
		await expect(page.locator('.gen-status')).not.toContainText('שנ׳');
		await expect(answers(page)).toContainText('שלום! זו תשובה לדוגמה.', { timeout: 15_000 });
		await expect(answers(page).locator('.think')).toHaveAccessibleName(/חשב/);
	});

	test('the thinking level stays when the engine does not answer for a moment, as after a change of the tools', async ({ page }) => {
		await open(page, 'chat');
		const level = page.getByRole('button', { name: /^חשיבה:/ });
		await expect(level).toBeVisible();
		let asked = 0;
		await page.route('**/props?*', async (route) => {
			asked += 1;
			if (asked > 2) return route.continue();
			await route.fulfill({ status: 503, json: { error: { message: 'Loading model' } } });
		});
		await page.locator('.rail [data-area="tools"]').click();
		await page.locator('#tools-tab-builtin').click();
		await page.getByRole('switch', { name: 'כתיבה ועריכה של קבצים' }).click();
		await page.locator('.rail [data-area="chat"]').click();
		await expect(composer(page)).toBeVisible();
		await expect(level).toBeVisible();
		await expect(page.getByRole('button', { name: /^כלים:/ })).toHaveText('כלים: 7');
		// A window that never got an answer asks again by itself.
		asked = 0;
		await page.reload();
		await expect(level).toBeVisible();
		expect(asked).toBeGreaterThan(2);
	});
});

test('a copied message shows a check mark for three seconds, and no message over the screen', async ({ page, context }) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await openApp(page, 'models', { live: loaded });
	const id = await seed(page, 'תשובה להעתקה');
	await page.goto(`/#/chat/${id}`);
	const copy = answers(page).getByRole('button', { name: 'העתקה' });
	const icon = () => copy.locator('svg').evaluateAll((all) => all.map((svg) => svg.innerHTML).join());
	await expect(copy).toBeVisible();
	const before = await icon();
	const started = Date.now();
	await copy.click();
	await expect(page.locator('.msg-ai .copied')).toHaveCount(1);
	// The two icons change places in a tenth of a second.
	await expect(copy.locator('svg')).toHaveCount(1);
	expect(await icon()).not.toBe(before);
	await expect(page.locator('.toast')).toHaveCount(0);
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('תשובה להעתקה');
	await expect(page.locator('.msg-ai .copied')).toHaveCount(0, { timeout: 5000 });
	expect(Date.now() - started).toBeGreaterThan(2700);
	await expect.poll(icon).toBe(before);
});

test('the bullets of a Hebrew list are at the right and stay clear of the line beside the thinking', async ({ page }) => {
	await openApp(page, 'models', { live: loaded });
	const id = await seed(page, '* **ראשון** ברשימה\n* Qwen נקרא מהכונן\n\nText:\n\n* one\n* two', { reasoning: 'צריך לבדוק:\n\n* כמה זיכרון פנוי\n* Qwen4 בהקשר ארוך', thinking_ms: 4000 });
	await page.goto(`/#/chat/${id}`);
	await answers(page).locator('.think').click();
	const lists = answers(page).locator('ul');
	await expect(lists).toHaveCount(3);
	expect(await lists.evaluateAll((items) => items.map((list) => getComputedStyle(list).direction))).toEqual(['rtl', 'rtl', 'ltr']);
	// Every item follows its list, also one that starts with an English name.
	expect(await answers(page).locator('li').evaluateAll((items) => items.every((item) => getComputedStyle(item).direction === getComputedStyle(item.parentElement!).direction))).toBe(true);
	const thinking = (await answers(page).locator('.think-body').boundingBox())!;
	for (const item of await answers(page).locator('.think-body li').all()) {
		const box = (await item.boundingBox())!;
		// The bullet hangs in the padding of the list, which is inside the line.
		expect(thinking.x + thinking.width - (box.x + box.width)).toBeGreaterThan(16);
	}
});

test.describe('the frame', () => {
	test('a message over the screen comes down under the head and covers none of its buttons', async ({ page }) => {
		await openApp(page, 'chat', { live: loaded });
		await page.locator('.composer input[type=file]').setInputFiles({ name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) });
		const toast = page.locator('.toast');
		await expect(toast).toBeVisible();
		await page.waitForTimeout(400);
		const box = (await toast.boundingBox())!;
		const head = (await page.locator('.chat-head').boundingBox())!;
		expect(box.y).toBeGreaterThanOrEqual(head.y + head.height);
		expect(box.y).toBeLessThan(head.y + head.height + 40);
	});

	test('the version is at the end of the strip and leads to the About page', async ({ page }) => {
		await openApp(page, 'chat', { live: loaded });
		const version = page.locator('.engine-strip [data-strip="version"]');
		await expect(version).toHaveText(/^\d+\.\d+\.\d+/);
		expect((await version.boundingBox())!.x).toBeLessThan(40);
		await version.click();
		await expect(page).toHaveURL(/#\/settings\/about$/);
	});

	test('the load bar follows the whole load, not only the weights', async ({ page }) => {
		await openApp(page, 'chat');
		const bar = page.locator('.engine-strip').getByRole('progressbar');
		const progress = { stages: ['text_model'], current: 'text_model', value: 1 };
		for (const load of [0.08, 0.55, 0.93]) {
			await pushLive(page, { models: { data: [{ id: 'gemma-3-12b', status: { value: 'loading', progress, load } }], stale: false } });
			await expect(bar).toHaveAttribute('aria-valuenow', String(Math.round(load * 100)));
		}
	});

	for (const route of ['server', 'models/qwen3-30b-a3b']) {
		test(`the short column of ${route} stays in its place while the settings scroll`, async ({ page }) => {
			await page.setViewportSize({ width: 1440, height: 900 });
			await openApp(page, route, { live: loaded, level: 'developer' });
			const card = page.locator('.side .card').first();
			await expect(card).toBeVisible();
			const side = page.locator('.side-col');
			const place = (await card.boundingBox())!;
			const main = page.locator('.mcol');
			// A page that is still being drawn has nothing to scroll.
			await expect.poll(() => main.evaluate((column) => column.scrollHeight - column.clientHeight)).toBeGreaterThan(700);
			await main.hover();
			await page.mouse.wheel(0, 700);
			await expect.poll(() => main.evaluate((column) => column.scrollTop)).toBeGreaterThan(200);
			expect((await card.boundingBox())!.y).toBe(place.y);
			// It has a scroll of its own only when its cards do not fit in the window.
			const fits = await side.evaluate((column) => column.scrollHeight <= column.clientHeight);
			await side.hover();
			await page.mouse.wheel(0, 700);
			await page.waitForTimeout(200);
			if (fits) expect((await card.boundingBox())!.y).toBe(place.y);
			else expect(await page.evaluate(() => scrollY)).toBe(0);
		});
	}

	test('nothing bounces at the end of a scroll', async ({ page }) => {
		await openApp(page, 'chat', { live: loaded, level: 'developer' });
		for (const area of ['chat', 'models', 'agents', 'tools', 'server', 'activity', 'settings']) {
			await page.locator(`.rail [data-area="${area}"]`).click();
			await expect(page.locator('main h1:visible').first()).toBeVisible();
			// A box inside a scroll area passes the wheel on to it, and the outer one of every chain ends the scroll quietly.
			const loose = await page.evaluate(() => {
				const scrolls = (element: Element) => element === document.documentElement || /(auto|scroll)/.test(getComputedStyle(element).overflowY);
				const quiet = (element: Element) => scrolls(element) && getComputedStyle(element).overscrollBehaviorY !== 'auto';
				return [document.documentElement, ...document.querySelectorAll('body, body *')].filter((element) => {
					if (!scrolls(element)) return false;
					for (let at: Element | null = element; at && at !== document.documentElement; at = at.parentElement) if (quiet(at)) return false;
					return element !== document.documentElement || !quiet(element);
				}).map((element) => element.className || element.tagName);
			});
			expect(loose, area).toEqual([]);
			// A box that only hides its overflow must hand the wheel over too: a name cut at its end once stopped the list under it.
			const stuck = await page.evaluate(() =>
				[...document.querySelectorAll('body *')]
					.filter((element) => getComputedStyle(element).overflowY === 'hidden' && getComputedStyle(element).overscrollBehaviorY !== 'auto' && element.checkVisibility())
					.map((element) => element.className || element.tagName)
			);
			expect(stuck, area).toEqual([]);
		}
	});
});

test.describe('what is sent to the model', () => {
	test('an English message from the Hebrew interface has no Hebrew letter in its whole request', async ({ page }) => {
		await open(page, 'chat', { results: { computer_status: { text: '{ "available_gib": 9.4 }' } }, tools: { folder: { enabled: true, read: true, write: true, shell: true } } });
		await expect(page.locator('html')).toHaveAttribute('lang', /^he/);
		await turns(page, { calls: [{ name: 'computer_status' }] }, { reply: 'There is 9.4 GB free.' });
		await send(page, 'How much memory is free?');
		await expect(answers(page)).toContainText('There is 9.4 GB free.');
		await expect.poll(async () => (await chatState(page)).requests.length).toBeGreaterThan(1);
		// The title of the conversation is asked for in English too.
		await page.waitForTimeout(500);
		for (const { body } of (await chatState(page)).requests) {
			expect(body.messages.length).toBeGreaterThan(0);
			expect(JSON.stringify(body).match(HEBREW)?.input ?? '').toBe('');
		}
		const first = (await chatState(page)).requests[0]!.body;
		expect(String(first.messages.find((message) => message.role === 'system')?.content)).toContain("Reply in the language of the user's message.");
		expect(String(first.messages.at(-1)?.content)).toMatch(/^How much memory is free\?\n<now>[^<]+<\/now>$/);
	});

	test('a model whose setting is "Never" gets the message as it was written', async ({ page }) => {
		await openApp(page, 'chat', { live: loaded });
		const query = '/api/model-profile?model=qwen3-30b-a3b';
		const { revision } = (await (await page.request.get(query)).json()) as { revision: number };
		await page.request.post('/api/model-profile', { data: { model: 'qwen3-30b-a3b', profile: { chat_context: 'off' }, revision } });
		await page.reload();
		await expect(composer(page)).toBeVisible();
		await send(page, 'Hello there');
		await expect(answers(page)).toContainText('שלום!');
		expect((await chatState(page)).requests[0]!.body.messages).toEqual([{ role: 'user', content: 'Hello there' }]);
	});
});
