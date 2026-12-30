// Wave K: the last fixes before wave UI-10 (docs/FIXES_PLAN_DEC2026_HE.md). The list of conversations that stays closed, the
// first-run wizard without a download, stopping a load, embedding models, recommended models and the new ideas of a new chat.
import { expect, test, type Page } from '@playwright/test';
import { axe, go, openApp, pushLive, said } from './helpers';
import { toast } from './tools-helpers';

const QWEN = 'qwen3-30b-a3b';
const GEMMA = 'gemma-3-12b';
const EMBED = 'embeddinggemma-2';
const GB = 1024 ** 3;

const models = (status: Record<string, string> = {}) => ({ data: [QWEN, GEMMA].map((id) => ({ id, status: { value: status[id] ?? 'unloaded' } })), stale: false });
const composer = (page: Page) => page.getByRole('textbox', { name: 'הודעה', exact: true });
const chip = (page: Page) => page.locator('.chat-head .model-chip');
const eject = (page: Page) => page.locator('.chat-head [data-action="unload"]');
const picker = (page: Page) => page.getByRole('dialog', { name: 'בחירת מודל לשיחה' });
const wizard = (page: Page) => page.locator('[data-onboarding]');
const row = (page: Page, name: string) => page.locator('.mrow', { hasText: name });
const library = async (page: Page) => (await (await page.request.get('/api/library')).json()) as { models: Record<string, unknown>[] };
const slowLoad = (page: Page, ms: number) => page.request.post('/api/test/load-time', { data: { ms } });
const status = async (page: Page, id: string) =>
	((await (await page.request.get('/api/test/state')).json()) as { models: { data: { id: string; status: { value: string } }[] } }).models.data.find((item) => item.id === id)?.status.value;

// The requests that load and unload, in their order.
function watch(page: Page) {
	const calls: string[] = [];
	page.on('request', (request) => {
		const path = new URL(request.url()).pathname;
		if (path === '/models/load' || path === '/models/unload') calls.push(`${path.slice(8)} ${(request.postDataJSON() as { model: string }).model}`);
	});
	return calls;
}

async function withEmbedding(page: Page, extra: Record<string, unknown> = {}) {
	const now = await library(page);
	const model = {
		id: EMBED, display_name: 'EmbeddingGemma 2', path: 'C:/Models/embeddinggemma-2-Q8_0.gguf', size_bytes: 0.3 * GB, favorite: false, available: true, missing: false, draft_only: false,
		purpose: 'embedding', metadata: { architecture: 'gemma-embedding', params: 270e6 }, ...extra
	};
	return { ...now, models: [...now.models, model] };
}

test.describe('the list of conversations', () => {
	const list = '.chat-head [data-toggle="list"]';

	test('stays closed after another screen and after a reload, until the user opens it', async ({ page }) => {
		await openApp(page, 'chat', { level: 'advanced' });
		const chat = page.locator('[data-chat]');
		await expect(chat).not.toHaveClass(/list-closed/);
		await page.locator(list).click();
		await expect(chat).toHaveClass(/list-closed/);
		await go(page, 'models');
		await expect(page.locator('#models-panel')).toBeVisible();
		await go(page, 'chat');
		// The chat is in the page also behind another screen.
		await expect(chat).toBeVisible();
		await expect(chat).toHaveClass(/list-closed/);
		await expect.poll(async () => ((await (await page.request.get('/api/ui-preferences')).json()) as { values: Record<string, unknown> }).values.listOpen).toBe(false);
		await page.reload();
		await expect(chat).toHaveClass(/list-closed/);
		await page.locator(list).click();
		await expect(chat).not.toHaveClass(/list-closed/);
		await go(page, 'models');
		await expect(page.locator('#models-panel')).toBeVisible();
		await go(page, 'chat');
		await expect(chat).toBeVisible();
		await expect(chat).not.toHaveClass(/list-closed/);
	});

	test('in a narrow window opens only for a moment, and that is not remembered', async ({ page }) => {
		await openApp(page, 'chat', { level: 'advanced' });
		const chat = page.locator('[data-chat]');
		await page.setViewportSize({ width: 720, height: 600 });
		await expect(chat).toHaveClass(/list-closed/);
		await page.locator(list).click();
		await expect(chat).not.toHaveClass(/list-closed/);
		await page.locator(list).click();
		await expect(chat).toHaveClass(/list-closed/);
		await page.setViewportSize({ width: 1280, height: 800 });
		await expect(chat).not.toHaveClass(/list-closed/);
	});
});

test.describe('the first-run wizard', () => {
	const empty = { library: { models: [], revision: 2, catalog_revision: 1 }, models: { data: [], stale: false } };
	const later = (page: Page) => page.getByRole('button', { name: 'להמשיך בלי להוריד' });
	const addFolder = (page: Page) => page.getByRole('button', { name: 'יש לי כבר מודלים: הוספת תיקייה' });
	const nextFolder = (page: Page, path: string) => page.request.post('/api/test/browse', { data: { path } });

	async function toModels(page: Page) {
		await page.getByRole('button', { name: 'בואו נתחיל' }).click();
		await page.getByRole('button', { name: 'הבא', exact: true }).click();
		await expect(wizard(page)).toHaveAttribute('data-step', '3');
	}

	async function openAgain(page: Page) {
		await openApp(page, 'settings/general');
		await page.keyboard.press('Control+k');
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('אשף');
		await page.keyboard.press('Enter');
		await expect(wizard(page)).toBeVisible();
	}

	test('goes on without a download: without models it leads to the models screen', async ({ page }) => {
		await openApp(page, 'chat', { onboarding: 'new', live: empty });
		await toModels(page);
		await later(page).click();
		await expect(wizard(page)).toHaveAttribute('data-step', '5');
		await expect(wizard(page)).toContainText('נשאר רק להוסיף מודל');
		await expect(page.getByRole('button', { name: 'לשיחה הראשונה' })).toHaveCount(0);
		expect(await axe(page)).toEqual([]);
		await wizard(page).getByRole('button', { name: 'למסך המודלים' }).click();
		await expect(wizard(page)).toBeHidden();
		await expect(page).toHaveURL(/#\/models/);
		const jobs = ((await (await page.request.get('/api/downloads')).json()) as { jobs: { created_at?: number }[] }).jobs;
		expect(jobs.filter((job) => (job.created_at ?? 0) * 1000 > Date.now() - 60_000)).toEqual([]);
	});

	test('goes on without a download when it opens again and there are models', async ({ page }) => {
		await openAgain(page);
		await toModels(page);
		await later(page).click();
		await expect(wizard(page)).toContainText('מודלים בספרייה');
		await page.getByRole('button', { name: 'לשיחה הראשונה' }).click();
		await expect(wizard(page)).toBeHidden();
		await expect(page).toHaveURL(/#\/chat/);
	});

	test('takes a folder that is in the list already, and does not add it twice', async ({ page }) => {
		await openAgain(page);
		await toModels(page);
		await nextFolder(page, 'C:/Models');
		await addFolder(page).click();
		await expect(wizard(page)).toHaveAttribute('data-step', '5');
		await expect(wizard(page)).toContainText('התיקייה כבר הייתה מחוברת, ויש בה 3 מודלים');
		const { folders } = (await (await page.request.get('/api/model-folders')).json()) as { folders: { path: string }[] };
		expect(folders.map((folder) => folder.path)).toEqual(['C:/Models']);
	});

	test('says in place what is wrong with a folder, and a window that was closed changes nothing', async ({ page }) => {
		await openApp(page, 'chat', { onboarding: 'new', live: empty });
		await toModels(page);
		await addFolder(page).click();
		await expect(addFolder(page)).toBeEnabled();
		await expect(wizard(page)).toHaveAttribute('data-step', '3');
		await nextFolder(page, 'E:/Empty');
		await addFolder(page).click();
		await expect(wizard(page)).toContainText('לא נמצאו בה קובצי GGUF');
		await nextFolder(page, 'E:/Broken');
		await addFolder(page).click();
		await expect(wizard(page)).toContainText('התיקייה לא חוברה');
		await expect(wizard(page)).toHaveAttribute('data-step', '3');
		expect(await axe(page)).toEqual([]);
		await nextFolder(page, 'E:/Models');
		await addFolder(page).click();
		await expect(wizard(page)).toContainText('מודל אחד נוסף לספרייה.');
	});
});

test.describe('stopping a load', () => {
	test('from the head of the chat: an X that stops, and the message that waits stays in the box', async ({ page }) => {
		const calls = watch(page);
		await openApp(page, 'chat', { live: { models: models() } });
		await slowLoad(page, 20_000);
		await expect(eject(page)).toBeDisabled();
		const icon = () => eject(page).locator('svg').evaluate((svg) => svg.innerHTML);
		const unload = await icon();
		await composer(page).fill('הודעה שמחכה');
		await chip(page).click();
		await picker(page).locator(`[data-model="${GEMMA}"]`).click();
		await expect(chip(page)).toContainText('Gemma 3 12B');
		await expect(eject(page)).toHaveAccessibleName('עצירת הטעינה של Gemma 3 12B');
		expect(await icon()).not.toBe(unload);
		expect(await axe(page)).toEqual([]);
		await eject(page).click();
		await expect(chip(page)).toHaveText('אין מודל טעון');
		await expect(said(page)).toContainText('הטעינה נעצרה.');
		await expect(eject(page)).toBeDisabled();
		expect(await icon()).toBe(unload);
		await expect(composer(page)).toHaveValue('הודעה שמחכה');
		expect(await status(page, GEMMA)).toBe('unloaded');
		expect(calls).toEqual([`load ${GEMMA}`, `unload ${GEMMA}`]);
	});

	test('another choice stops the first load and starts at once', async ({ page }) => {
		const calls = watch(page);
		await openApp(page, 'chat', { live: { models: models() } });
		await slowLoad(page, 20_000);
		await chip(page).click();
		await picker(page).locator(`[data-model="${GEMMA}"]`).click();
		await expect(chip(page)).toContainText('Gemma 3 12B');
		await expect.poll(() => status(page, GEMMA)).toBe('loading');
		await slowLoad(page, 300);
		await chip(page).click();
		await picker(page).locator(`[data-model="${QWEN}"]`).click();
		await expect(chip(page)).toContainText('Qwen3 30B A3B');
		await expect(eject(page)).toHaveAccessibleName('פריקת Qwen3 30B A3B');
		expect(await status(page, GEMMA)).toBe('unloaded');
		expect(calls).toEqual([`load ${GEMMA}`, `unload ${GEMMA}`, `load ${QWEN}`]);
	});

	test('from the row of the library', async ({ page }) => {
		await openApp(page, 'models', { live: { models: models() } });
		await slowLoad(page, 20_000);
		await row(page, 'Gemma 3 12B').getByRole('button', { name: 'טעינה', exact: true }).click();
		const stop = row(page, 'Gemma 3 12B').getByRole('button', { name: 'עצירה', exact: true });
		await expect(stop).toBeEnabled();
		expect(await axe(page)).toEqual([]);
		await stop.click();
		await expect(said(page)).toContainText('הטעינה נעצרה.');
		await expect(row(page, 'Gemma 3 12B').getByRole('button', { name: 'טעינה', exact: true })).toBeEnabled();
		expect(await status(page, GEMMA)).toBe('unloaded');
	});
});

test.describe('the list of models in the chat', () => {
	for (const locale of ['he', 'en'] as const) {
		// The name of the model and the button that unloads it look like one part, so the list stands under both.
		test(`opens in the middle under the name and the unload button, inside the window (${locale})`, async ({ page }) => {
			await openApp(page, 'chat', { locale, live: { models: models({ [QWEN]: 'loaded' }) } });
			for (const width of [1440, 1100, 720]) {
				await page.setViewportSize({ width, height: 800 });
				await chip(page).click();
				const menu = page.locator('.menu[role="dialog"]');
				await expect(menu).toBeVisible();
				await page.waitForTimeout(250);
				const buttons = await page.locator('.model-actions button').evaluateAll((all) => all.map((button) => button.getBoundingClientRect()).filter((box) => box.width > 0).map(({ left, right }) => ({ left, right })));
				expect(buttons).toHaveLength(2);
				const middle = (Math.min(...buttons.map((button) => button.left)) + Math.max(...buttons.map((button) => button.right))) / 2;
				const box = (await menu.boundingBox())!;
				expect(Math.abs(box.x + box.width / 2 - middle)).toBeLessThanOrEqual(1.5);
				expect(box.width).toBe(390);
				await page.keyboard.press('Escape');
				await expect(menu).toBeHidden();
			}
			await page.setViewportSize({ width: 360, height: 640 });
			await chip(page).click();
			const box = (await page.locator('.menu[role="dialog"]').boundingBox())!;
			expect(box.x).toBeGreaterThanOrEqual(0);
			expect(box.x + box.width).toBeLessThanOrEqual(360);
		});
	}

	test('keeps the MTP tag in the line of the name, and the state is in the second line', async ({ page }) => {
		await openApp(page, 'chat', { live: { models: models({ [QWEN]: 'loaded' }) } });
		const now = await library(page);
		const long = now.models.map((model) =>
			model.id === QWEN ? { ...model, display_name: 'Qwen4 35B-A3B', path: 'C:/Models/Qwen4-35B-A3B-UD-IQ4_NL.gguf', mmproj: 'mmproj.gguf', metadata: { expert_count: 256, supports_tools: true, supports_reasoning: true, supports_mtp: true } } : model
		);
		await pushLive(page, { library: { ...now, models: long } });
		await chip(page).click();
		const item = picker(page).locator(`[data-model="${QWEN}"]`);
		await expect(item).toContainText('MTP');
		const tops = await item.locator('.line').first().evaluate((line) => [...line.children].map((part) => Math.round(part.getBoundingClientRect().top + part.getBoundingClientRect().height / 2)));
		expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(3);
		const pill = (await item.locator('.pill').boundingBox())!;
		const fit = (await item.locator('.fit-label').boundingBox())!;
		expect(Math.abs(pill.y + pill.height / 2 - (fit.y + fit.height / 2))).toBeLessThanOrEqual(2);
	});
});

test.describe('an embedding model', () => {
	test('has a tag in the library, and is not offered for a chat', async ({ page }) => {
		await openApp(page, 'chat', { live: { models: models({ [QWEN]: 'loaded' }) } });
		await pushLive(page, { library: await withEmbedding(page) });
		await chip(page).click();
		await expect(picker(page).locator(`[data-model="${GEMMA}"]`)).toBeVisible();
		await expect(picker(page)).not.toContainText('EmbeddingGemma');
		await page.keyboard.press('Escape');
		await go(page, 'models?kind=embedding');
		await expect(row(page, 'EmbeddingGemma 2').locator('.mtags')).toContainText('הטמעה');
		expect(await axe(page)).toEqual([]);
	});

	test('does not become the model of the chat when it runs, and its row has no new chat', async ({ page }) => {
		await openApp(page, 'chat', { live: { models: models() } });
		await pushLive(page, { library: await withEmbedding(page), models: { data: [{ id: EMBED, status: { value: 'loaded' } }], stale: false } });
		await expect(chip(page)).toHaveText('אין מודל טעון');
		await go(page, 'models?kind=embedding');
		await expect(row(page, 'EmbeddingGemma 2').getByRole('button', { name: 'פריקה', exact: true })).toBeVisible();
		await expect(row(page, 'EmbeddingGemma 2').getByRole('button', { name: /^שיחה חדשה/ })).toHaveCount(0);
	});
});

test('the per-layer table (PLE) has a tag of its own, and the active weights have one too', async ({ page }) => {
	await openApp(page, 'models');
	const now = await library(page);
	const changed = now.models.map((model) => (model.id === QWEN ? { ...model, metadata: { expert_count: 256, params: 35.04e9, active_params: 3.83e9, ple_params: 20.48e9 } } : model));
	await pushLive(page, { library: { ...now, models: changed } });
	// Two tags, as one with both languages reads in a wrong order.
	const tags = row(page, 'Qwen3 30B A3B').locator('.mtags .tag');
	await expect(tags.nth(0)).toHaveText('MoE · 35B');
	await expect(tags.nth(1)).toHaveText('3.8B פעילים');
	await expect(tags.nth(1)).toHaveAttribute('data-tip', /.+/);
	await expect(row(page, 'Qwen3 30B A3B').locator('.mtags')).toContainText('PLE · 20B');
});

test('a folder that is not connected is told once, and the buttons do not cover it', async ({ page }) => {
	await openApp(page, 'models');
	const now = await library(page);
	await pushLive(page, { library: { ...now, models: now.models.map((model) => (model.id === GEMMA ? { ...model, missing: true, available: false, folder_missing: true } : model)) } });
	const gone = row(page, 'Gemma 3 12B');
	for (const width of [1440, 1180, 1000, 760]) {
		await page.setViewportSize({ width, height: 800 });
		await expect(gone).toContainText('התיקייה או הכונן לא זמינים');
		await expect(gone).not.toContainText('הקובץ לא נמצא בכונן');
		await expect(gone.locator('.pill')).toHaveCount(0);
		const text = (await gone.getByText('התיקייה או הכונן לא זמינים').boundingBox())!;
		const button = (await gone.getByRole('button', { name: 'איתור הקובץ' }).boundingBox())!;
		const apart = text.x >= button.x + button.width || button.x >= text.x + text.width || text.y >= button.y + button.height || button.y >= text.y + text.height;
		expect(apart, `at ${width}`).toBe(true);
	}
	expect(await axe(page)).toEqual([]);
});

test.describe('recommended models in Discover', () => {
	const cards = (page: Page) => page.locator('[data-suggestions] .result');

	test('are there before a search, start a download, and leave when a search begins', async ({ page }) => {
		await openApp(page, 'discover');
		await expect(cards(page)).toHaveCount(4);
		await expect(cards(page).locator('.mname bdi')).toHaveText(['LFM3 1.7B', 'Qwen3.5 4B', 'Gemma 4 E4B', 'Qwen4 35B-A3B']);
		await expect(page.locator('.result[data-repo="google/gemma-4-E4B-it-qat-q4_0-gguf"] .mtags')).toContainText('PLE · 2.8B');
		expect(await axe(page)).toEqual([]);
		const order = await cards(page).evaluateAll((list) => list.map((card) => card.getAttribute('data-repo')));
		await go(page, 'chat');
		await go(page, 'discover');
		await expect(cards(page)).toHaveCount(4);
		await expect.poll(() => cards(page).evaluateAll((list) => list.map((card) => card.getAttribute('data-repo')))).toEqual(order);

		await page.getByRole('button', { name: 'הורדה של Qwen3.5 4B, 3.2GB' }).click();
		await expect(said(page)).not.toBeEmpty();
		await expect(page).toHaveURL(/#\/discover\/downloads$/);
		await go(page, 'discover');
		await expect(page.getByRole('button', { name: 'Qwen3.5 4B כבר בהורדה' })).toBeDisabled();
		const { jobs } = (await (await page.request.get('/api/downloads')).json()) as { jobs: { url: string; extra_urls?: string[] }[] };
		expect(jobs.at(-1)!.url).toMatch(/unsloth\/Qwen3\.5-4B-GGUF\/.*Qwen3\.5-4B-Q4_K_M\.gguf$/);
		expect(jobs.at(-1)!.extra_urls).toHaveLength(1);

		await page.getByRole('textbox', { name: /חיפוש ב-Hugging Face/ }).fill('qwen4');
		await expect(cards(page)).toHaveCount(0);
	});

	test('give the places of installed models to others', async ({ page }) => {
		await openApp(page, 'discover');
		const now = await library(page);
		const add = (id: string, name: string, params: number) => ({ id, display_name: name, path: `C:/Models/${id}.gguf`, size_bytes: GB, favorite: false, available: true, missing: false, draft_only: false, metadata: { params } });
		await pushLive(page, { library: { ...now, models: [...now.models, add('lfm3-1.7b', 'LFM3 1.7B', 1.73e9), add('qwen3.5-4b', 'Qwen3.5 4B', 4.21e9)] } });
		await expect(cards(page).locator('.mname bdi').first()).toHaveText('Gemma 4 E4B');
		await expect(cards(page)).toHaveCount(4);
		const names = await cards(page).locator('.mname bdi').allTextContents();
		expect(names).not.toContain('LFM3 1.7B');
		expect(names).not.toContain('Qwen3.5 4B');
		for (const name of names.slice(2)) expect(['Gemma 4 26B-A4B', 'Gemma 4 E2B', 'Qwen3.5 9B', 'Inkling 2 Mini 26B-A4B']).toContain(name);
	});
});

for (const [sign, after] of [['…', ' '], [':', ':\n']] as const) {
	test(`an idea of a new chat that ends with "${sign}" waits for the user, with the cursor after it`, async ({ page }) => {
		await openApp(page, 'chat', { live: { models: models({ [QWEN]: 'loaded' }) } });
		const ideas = page.locator('[data-starter]');
		await expect(ideas).toHaveCount(3);
		// The ideas change with each new chat, so this looks until one of this kind comes.
		const open = ideas.filter({ hasText: new RegExp(`${sign}\\s*$`) });
		for (let round = 0; round < 30 && (await open.count()) === 0; round++) {
			for (const text of await ideas.allTextContents()) expect(text.trim()).not.toMatch(/[.!?]$/);
			await composer(page).fill(`שאלה ${round}`);
			await composer(page).press('Enter');
			await expect(page).toHaveURL(/#\/chat\/[0-9a-f]+$/);
			await expect(page.locator('.msg-ai.streaming')).toHaveCount(0);
			await go(page, 'chat');
			await expect(ideas).toHaveCount(3);
		}
		const text = (await open.first().textContent())!.trim().slice(0, -1);
		await open.first().click();
		await expect(composer(page)).toBeFocused();
		await expect(composer(page)).toHaveValue(text + after);
		await page.keyboard.type('בדיקה');
		await expect(composer(page)).toHaveValue(`${text}${after}בדיקה`);
	});
}
