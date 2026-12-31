// Wave UI-3: the models area (library, discover, downloads), the model page and the "Models and storage" settings,
// against the test manager in server.mjs and models-server.mjs.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { axe, go, moreSettings, openApp, pushLive, said, type Level } from './helpers';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

function loaded(id = 'qwen3-30b-a3b') {
	return {
		models: {
			data: [
				{ id: 'qwen3-30b-a3b', status: { value: id === 'qwen3-30b-a3b' ? 'loaded' : 'unloaded' } },
				{ id: 'gemma-3-12b', status: { value: id === 'gemma-3-12b' ? 'loaded' : 'unloaded' } }
			],
			stale: false
		},
		metrics: {
			models: {
				[id]: {
					generating: false,
					tokens_per_second: 3.1,
					prompt_tokens_per_second: 40,
					drive_bytes_per_second: 182 * MB,
					engine: true,
					paging: { enabled: true, process_rss_bytes: 8.2 * GB, cache_hit_rate: 0.8, cache_committed_bytes: 6 * GB, cache_limit_bytes: 6 * GB, resident_experts: 900, bytes_read: 1 }
				}
			},
			memory: { total_bytes: 16 * GB, available_bytes: 4.8 * GB }
		}
	};
}

const rows = (page: Page) => page.locator('.mrow');
const headMenu = (page: Page) => page.locator('.head-actions').getByRole('button', { name: 'עוד' }).click();
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });
const toast = (page: Page) => page.locator('.toast:not([inert])');

async function nextPick(page: Page, path: string) {
	await page.request.post('/api/test/browse', { data: { cancelled: false, path } });
}

async function profileOf(page: Page, model: string) {
	return (await page.request.get(`/api/model-profile?model=${model}`)).json();
}

test.describe('library', () => {
	test('lists the models with their size, fit and state, without draft models', async ({ page }) => {
		await openApp(page, 'models');
		await expect(page.locator('h1:visible')).toHaveText('מודלים');
		await expect(page.locator('.page-sub')).toHaveText('2 מודלים · 25.9GB בכונן');
		await expect(rows(page)).toHaveCount(2);
		// The favorite comes first while nothing was used yet.
		await expect(rows(page).nth(0)).toContainText('Qwen3 30B A3B');
		await expect(row(page, 'Qwen3 30B A3B')).toContainText('דרך SSD');
		await expect(row(page, 'Qwen3 30B A3B')).toContainText('Q4_K_M');
		// A model that is not loaded gets no state word (wave UI-8.4).
		await expect(row(page, 'Qwen3 30B A3B').locator('.pill')).toHaveCount(0);
		await expect(row(page, 'Qwen3 30B A3B')).not.toContainText('כבוי');
		await expect(row(page, 'Gemma 3 12B')).toContainText('מתאים לזיכרון');
		await expect(page.getByText('Qwen3 0.6B')).toHaveCount(0);
		await expect(page.getByRole('tab', { name: 'הספרייה שלי' })).toHaveAttribute('aria-selected', 'true');
	});

	test('searches, filters, sorts and switches to a grid', async ({ page }) => {
		await openApp(page, 'models');
		await page.getByRole('searchbox', { name: 'חיפוש מודל' }).or(page.getByRole('textbox', { name: 'חיפוש מודל' })).fill('gemma');
		await expect(rows(page)).toHaveCount(1);
		await expect(rows(page)).toContainText('Gemma 3 12B');
		await page.getByRole('textbox', { name: 'חיפוש מודל' }).or(page.getByRole('searchbox', { name: 'חיפוש מודל' })).fill('');
		await page.getByRole('button', { name: 'מועדפים' }).click();
		await expect(page.getByRole('button', { name: 'מועדפים' })).toHaveAttribute('aria-pressed', 'true');
		await expect(rows(page)).toHaveCount(1);
		await expect(rows(page)).toContainText('Qwen3 30B A3B');
		await page.getByRole('button', { name: 'הכול' }).click();
		await page.getByRole('combobox', { name: 'מיון' }).selectOption({ label: 'לפי גודל' });
		await expect(rows(page).nth(0)).toContainText('Qwen3 30B A3B');
		await page.getByRole('combobox', { name: 'מיון' }).selectOption({ label: 'לפי שם' });
		await expect(rows(page).nth(0)).toContainText('Gemma 3 12B');
		await page.getByRole('button', { name: 'רשת' }).click();
		await expect(page.locator('.mcard')).toHaveCount(2);
		await expect(rows(page)).toHaveCount(0);
	});

	test('marks a favorite, live in Spark Edge', async ({ page }) => {
		await openApp(page, 'models');
		const star = row(page, 'Gemma 3 12B').getByRole('button', { name: 'מועדף' });
		await expect(star).toHaveAttribute('aria-pressed', 'false');
		await star.click();
		await expect(star).toHaveAttribute('aria-pressed', 'true');
		const library = await (await page.request.get('/api/library')).json();
		expect(library.models.find((model: { id: string }) => model.id === 'gemma-3-12b').favorite).toBe(true);
	});

	test('loads a model and follows its state', async ({ page }) => {
		await openApp(page, 'models');
		const swap = row(page, 'Gemma 3 12B').locator('.swap-btn');
		const star = row(page, 'Gemma 3 12B').getByRole('button', { name: 'מועדף' });
		const before = { swap: await swap.boundingBox(), star: await star.boundingBox() };
		await row(page, 'Gemma 3 12B').getByRole('button', { name: 'טעינה', exact: true }).click();
		await expect(said(page)).toContainText('טוען את Gemma 3 12B');
		await expect(row(page, 'Gemma 3 12B').locator('.pill')).toHaveText('טעון');
		// "Unload" takes the place and the width of "Load", and the star does not move (wave UI-8.4).
		await expect(swap).toHaveAccessibleName('פריקה');
		const after = { swap: await swap.boundingBox(), star: await star.boundingBox() };
		expect(after.swap?.width).toBe(before.swap?.width);
		expect(after.swap?.x).toBe(before.swap?.x);
		expect(after.star?.x).toBe(before.star?.x);
		// A loaded model offers a chat: a new conversation with this model.
		await row(page, 'Gemma 3 12B').getByRole('button', { name: 'שיחה' }).click();
		await expect(page).toHaveURL(/#\/chat$/);
		await expect(page.locator('.chat-head .model-chip')).toContainText('Gemma 3 12B');
	});

	test('a model that loads moves alone to "Loaded now", and the list keeps its order (wave UI-8.4)', async ({ page }) => {
		const GBs = 1024 ** 3;
		const entry = (id: string, name: string, size: number, lastUsed: number) => ({ id, display_name: name, path: `C:/Models/${id}.gguf`, size_bytes: size * GBs, favorite: false, available: true, missing: false, draft_only: false, last_used: lastUsed, metadata: {} });
		const library = { models: [entry('qwen3-4b', 'Qwen3 4B', 2.5, 300), entry('gemma-3-4b', 'Gemma 3 4B', 2.4, 200), entry('qwen3-8b', 'Qwen3 8B', 5, 100)], revision: 3, catalog_revision: 1 };
		const models = { data: library.models.map((model) => ({ id: model.id, status: { value: 'unloaded' } })), stale: false };
		await openApp(page, 'models', { live: { library, models } });
		const order = () => page.locator('#models-panel .mrow').evaluateAll((list) => list.map((item) => item.getAttribute('data-model')));
		await expect.poll(order).toEqual(['qwen3-4b', 'gemma-3-4b', 'qwen3-8b']);
		await expect(page.locator('#models-panel h3.family')).toHaveCount(0);
		await row(page, 'Qwen3 8B').getByRole('button', { name: 'טעינה', exact: true }).click();
		await expect(said(page)).toContainText('טוען את Qwen3 8B');
		// "Loaded" is the label beside the name; the maker tile looks the same in every row.
		await expect(row(page, 'Qwen3 8B').locator('.pill-live')).toBeVisible();
		await expect(page.locator('.hex-tile.live')).toHaveCount(0);
		// Only the loaded model moved; the other Qwen model stays in its place.
		await expect(page.locator('#models-panel h3.family')).toHaveText([/טעון עכשיו\s*1/, /כל המודלים\s*2/]);
		await expect.poll(order).toEqual(['qwen3-8b', 'qwen3-4b', 'gemma-3-4b']);
		await row(page, 'Qwen3 8B').getByRole('button', { name: 'פריקה' }).click();
		await expect(page.locator('#models-panel h3.family')).toHaveCount(0);
		await expect.poll(order).toEqual(['qwen3-4b', 'gemma-3-4b', 'qwen3-8b']);
		// The logo of the maker takes the place of the letter.
		await expect(row(page, 'Gemma 3 4B').locator('.hex-tile img.vendor-mark')).toHaveAttribute('src', /google-color/);
		await expect(row(page, 'Gemma 3 4B').locator('.hex-tile')).toHaveAttribute('data-tip', 'Google');
	});

	test('a maker with no logo shows the image that the download saved, and a broken image gives the generic icon (wave UI-8.4)', async ({ page }) => {
		const GBs = 1024 ** 3;
		const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000' + '1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
		await page.route('**/api/model-maker-image?*', (route) =>
			route.request().url().includes('model=lab-7b') ? route.fulfill({ status: 200, contentType: 'image/png', body: png }) : route.fulfill({ status: 404, body: '' })
		);
		const entry = (id: string, name: string, maker: string) => ({ id, display_name: name, path: `C:/Models/${id}.gguf`, size_bytes: 4 * GBs, favorite: false, available: true, missing: false, draft_only: false, maker_image: true, metadata: { maker } });
		const library = { models: [entry('lab-7b', 'Lab 7B', 'SomeLab'), entry('broken-7b', 'Broken 7B', 'OtherLab'), { ...entry('plain-7b', 'Plain 7B', ''), maker_image: false, metadata: {} }], revision: 3, catalog_revision: 1 };
		const models = { data: library.models.map((model) => ({ id: model.id, status: { value: 'unloaded' } })), stale: false };
		await openApp(page, 'models', { live: { library, models } });
		const image = row(page, 'Lab 7B').locator('.hex-tile img.vendor-mark.maker');
		await expect(image).toHaveAttribute('src', '/api/model-maker-image?model=lab-7b');
		await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(1);
		await expect(row(page, 'Lab 7B').locator('.hex-tile')).toHaveAttribute('data-tip', 'SomeLab');
		await expect(row(page, 'Broken 7B').locator('.hex-tile .vendor-mark.generic')).toBeVisible();
		await expect(row(page, 'Broken 7B').locator('.hex-tile img')).toHaveCount(0);
		await expect(row(page, 'Plain 7B').locator('.hex-tile .vendor-mark.generic')).toBeVisible();
		await page.goto('/#/models/lab-7b');
		await expect(page.locator('.hex-tile.lg img.vendor-mark.maker')).toHaveAttribute('src', '/api/model-maker-image?model=lab-7b');
		await expect(page.getByRole('button', { name: 'העלאת תמונה' })).toHaveCount(0);
		await go(page, 'models/broken-7b');
		await expect(page.locator('.hex-tile.lg').getByRole('button', { name: 'העלאת תמונה' })).toBeVisible();
	});

	test('uses the Inkling logo and opens the image picker inside the Spark Edge fallback', async ({ page }) => {
		const entry = (id: string, display_name: string, file: string) => ({ id, display_name, path: `C:/Models/${file}.gguf`, size_bytes: GB, favorite: false, available: true, missing: false, draft_only: false, metadata: {} });
		const plain = entry('plain', 'Plain 7B', 'Plain-7B');
		const inkling = entry('inkling', 'Inkling 2 Mini', 'Inkling-2-Mini-IQ4_NL');
		const library = { models: [plain, inkling], revision: 3, catalog_revision: 1 };
		const png = readFileSync(new URL('../../src/lib/assets/vendors/thinkingmachines.png', import.meta.url));
		await page.route('**/api/model-image?*', async (route) => {
			const request = route.request();
			const params = new URL(request.url()).searchParams;
			expect(params.get('model')).toBe('plain');
			switch (request.method()) {
				case 'PUT':
					expect(params.get('v')).toBe('');
					expect(request.postDataBuffer()?.subarray(0, 8)).toEqual(png.subarray(0, 8));
					await route.fulfill({ json: { ...library, models: [{ ...plain, user_image: 'uploaded' }, inkling], revision: 4 } });
					break;
				case 'GET':
					await route.fulfill({ contentType: 'image/png', body: png });
					break;
				case 'DELETE':
					expect(params.get('v')).toBe('uploaded');
					await route.fulfill({ json: { ...library, revision: 5 } });
					break;
			}
		});
		await openApp(page, 'models', { live: { library } });
		const logo = row(page, 'Inkling 2 Mini').locator('.hex-tile img.vendor-mark');
		await expect(logo).toHaveAttribute('src', /thinkingmachines/);
		await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
		await go(page, 'models/inkling');
		const tile = page.locator('.mhead .hex-tile.lg');
		await expect(tile.locator('img.vendor-mark')).toHaveAttribute('src', /thinkingmachines/);
		await expect(tile.getByRole('button')).toHaveCount(0);
		await go(page, 'models/plain');
		const mark = tile.locator('.generic .brand-mark');
		await expect(mark).toHaveCSS('background-image', /spark-edge-mono-dark/);
		const upload = tile.getByRole('button', { name: 'העלאת תמונה' });
		await expect(page.getByRole('button', { name: 'העלאת תמונה' })).toHaveCount(1);
		await expect(upload).toBeVisible();
		const [chooser] = await Promise.all([page.waitForEvent('filechooser'), upload.click()]);
		await chooser.setFiles({ name: 'custom.png', mimeType: 'image/png', buffer: png });
		const preview = page.getByRole('dialog', { name: 'תצוגה מקדימה של התמונה' });
		await expect(preview.locator('canvas')).toBeVisible();
		await preview.getByRole('button', { name: 'שמירת תמונה' }).click();
		await expect(tile.locator('img.vendor-mark')).toHaveAttribute('src', /v=uploaded/);
		await expect(upload).toHaveCount(0);
		await tile.getByRole('button', { name: 'פעולות לתמונת המודל' }).click();
		await page.getByRole('menuitem', { name: 'חזרה לתמונה אוטומטית' }).click();
		await expect(mark).toBeVisible();
		await expect(upload).toBeVisible();
	});

	test('shows the measured writing speed of each model, also when it is not loaded (wave UI-8.4)', async ({ page }) => {
		const GBs = 1024 ** 3;
		const library = {
			models: [
				{ id: 'qwen3-4b', display_name: 'Qwen3 4B', path: 'C:/Models/qwen3-4b.gguf', size_bytes: 2.5 * GBs, favorite: false, available: true, missing: false, draft_only: false, metadata: {}, speed: { tokens_per_second: 14.2, samples: 12, updated_ms: 1 } },
				{ id: 'gemma-3-4b', display_name: 'Gemma 3 4B', path: 'C:/Models/gemma-3-4b.gguf', size_bytes: 2.4 * GBs, favorite: false, available: true, missing: false, draft_only: false, metadata: {} }
			],
			revision: 3,
			catalog_revision: 1
		};
		const models = { data: library.models.map((model) => ({ id: model.id, status: { value: 'unloaded' } })), stale: false };
		await openApp(page, 'models', { live: { library, models } });
		const label = row(page, 'Qwen3 4B').locator('.fit .says').last().locator('span').first();
		await expect(label).toContainText('כ-14.2 טוקנים/שנ׳');
		await expect(label).toHaveAttribute('data-tip', 'נמדד ב-12 בקשות');
		await expect(row(page, 'Gemma 3 4B').locator('.fit')).not.toContainText('טוקנים');
		await page.goto('/#/models/qwen3-4b');
		await expect(page.locator('[data-speed]')).toHaveText('כ-14.2 טוקנים/שנ׳ · נמדד ב-12 בקשות');
	});

	test('renames a model, and removes it with an undo', async ({ page }) => {
		await openApp(page, 'models');
		await row(page, 'Gemma 3 12B').getByRole('button', { name: 'עוד' }).click();
		await page.getByRole('menuitem', { name: 'שינוי השם שמוצג' }).click();
		const name = page.getByRole('dialog').getByRole('textbox', { name: 'השם שמוצג למודל' });
		await expect(name).toHaveValue('Gemma 3 12B');
		await name.fill('Gemma לעבודה');
		await page.getByRole('dialog').getByRole('button', { name: 'שמירה' }).click();
		await expect(said(page)).toContainText('השם עודכן');
		await expect(row(page, 'Gemma לעבודה')).toHaveCount(1);

		await row(page, 'Gemma לעבודה').getByRole('button', { name: 'עוד' }).click();
		await page.getByRole('menuitem', { name: 'הסרה מהספרייה' }).click();
		await expect(rows(page)).toHaveCount(1);
		await expect(toast(page)).toContainText('הקובץ נשאר בכונן');
		await toast(page).getByRole('button', { name: 'ביטול' }).click();
		await expect(row(page, 'Gemma לעבודה')).toHaveCount(1);
		await expect(said(page)).toContainText('חזר לספרייה');
	});

	test('a missing file is marked, and comes back when its new place is chosen', async ({ page }) => {
		await openApp(page, 'models');
		const library = await (await page.request.get('/api/library')).json();
		const models = library.models.map((model: { id: string }) => (model.id === 'gemma-3-12b' ? { ...model, missing: true, available: false } : model));
		await pushLive(page, { library: { ...library, models } });
		// One message says it, not two.
		await expect(row(page, 'Gemma 3 12B')).toContainText('הקובץ לא נמצא בכונן');
		await expect(row(page, 'Gemma 3 12B')).not.toContainText('קובץ חסר');
		// Choosing nothing changes nothing.
		await row(page, 'Gemma 3 12B').getByRole('button', { name: 'איתור הקובץ' }).click();
		await expect(row(page, 'Gemma 3 12B')).toContainText('הקובץ לא נמצא בכונן');
		await nextPick(page, 'D:/Moved/gemma-3-12b-it-Q4_K_M.gguf');
		await row(page, 'Gemma 3 12B').getByRole('button', { name: 'איתור הקובץ' }).click();
		await expect(said(page)).toContainText('Gemma 3 12B שוב זמין');
		await expect(row(page, 'Gemma 3 12B').locator('.pill')).toHaveCount(0);
		await expect(row(page, 'Gemma 3 12B').getByRole('button', { name: 'טעינה', exact: true })).toBeEnabled();
	});

	test('adds a model from a path, and a folder from the picker', async ({ page }) => {
		await openApp(page, 'models');
		await page.getByRole('button', { name: 'הוספה מהמחשב' }).click();
		const sheet = page.getByRole('dialog', { name: 'הוספת מודל מהמחשב' });
		await expect(sheet).toContainText('הקובץ לא מועתק');
		await sheet.getByRole('textbox', { name: 'או הדבקת נתיב' }).fill('D:/Models/Phi-5-mini-Q8_0.gguf');
		await sheet.getByRole('button', { name: 'הוספה', exact: true }).click();
		await expect(toast(page)).toHaveText(/נוסף מודל אחד לספרייה/);
		await expect(row(page, 'Phi-5-mini-Q8_0')).toHaveCount(1);

		await page.getByRole('button', { name: 'הוספה מהמחשב' }).click();
		await nextPick(page, 'E:/More models');
		await page.getByRole('dialog').getByRole('button', { name: /בחירת תיקייה/ }).click();
		await expect(page.getByRole('dialog').getByRole('textbox', { name: 'או הדבקת נתיב' })).toHaveValue('E:/More models');
		await page.getByRole('dialog').getByRole('button', { name: 'הוספה', exact: true }).click();
		await expect(said(page)).toContainText('התיקייה נוספה. נמצא בה מודל אחד.');
		const folders = await (await page.request.get('/api/model-folders')).json();
		expect(folders.folders.map((folder: { path: string }) => folder.path)).toContain('E:/More models');
	});

	test('an empty library says how to start', async ({ page }) => {
		await openApp(page, 'models', { live: { library: { models: [], revision: 2, catalog_revision: 1 } } });
		await expect(page.getByText('עוד אין מודלים בספרייה')).toBeVisible();
		await expect(page.locator('.page-sub')).toHaveText('0 מודלים · 0KB בכונן');
	});
});

test.describe('the memory bar', () => {
	const read = async (bar: ReturnType<Page['locator']>) => ({ parts: await bar.getAttribute('data-memory-bar'), label: await bar.locator('.mem').getAttribute('aria-label') });

	test('says how much memory a model takes, the same in the row, on the model page and in the agent window', async ({ page }) => {
		await openApp(page, 'models');
		const gemma = row(page, 'Gemma 3 12B');
		const inRow = await read(gemma.locator('[data-memory-bar]'));
		expect(inRow.parts).toMatch(/^memory:\d+$/);
		expect(inRow.label).toMatch(/^[\d.]+GB מתוך 12GB\. הקו מסמן איפה נגמר הזיכרון שמודלים יכולים לתפוס\.$/);
		await expect(gemma.locator('.mem .past')).toHaveCount(0);
		await expect(gemma.locator('.fit')).not.toContainText('%');
		// A model through the SSD says how much memory it takes, and how it is divided.
		const big = row(page, 'Qwen3 30B A3B');
		await expect(big.locator('.fit-tag')).toHaveText('דרך SSD');
		await expect(big.locator('.fit')).toContainText(/[\d.]+GB מתוך 12GB/);
		await expect(big.locator('.fit')).toContainText(/\d+% בזיכרון, \d+% ב-SSD/);
		await expect(big.locator('[data-memory-bar]')).toHaveAttribute('data-memory-bar', /^memory:\d+ ssd:\d+$/);

		await page.goto('/#/models/gemma-3-12b');
		const side = page.locator('.side [data-memory-bar]');
		await expect(side).toBeVisible();
		expect(await read(side)).toEqual(inRow);
		await expect(side.locator('.legend')).toContainText('המודל ייקח, עם מקום לשיחה');
		await expect(side.locator('.legend')).toContainText('נשאר פנוי בזיכרון');
		await page.goto('/#/models/qwen3-30b-a3b');
		await expect(side.locator('.zones')).toHaveText(/הזיכרון של המחשב\s*SSD/);
		await expect(page.locator('.side .verdict')).toContainText('המודל עובד במלואו, רק לאט יותר.');

		await page.goto('/#/chat');
		await page.locator('.chat-head .model-chip').click();
		await page.getByRole('dialog', { name: 'בחירת מודל לשיחה' }).locator('[data-model="gemma-3-12b"]').click();
		await expect(page.locator('.insp-model').getByRole('link', { name: 'Gemma 3 12B' })).toHaveAttribute('href', '#/models/gemma-3-12b');

		await page.goto('/#/agents');
		await page.locator('[data-agent="claude-code"] .btn-primary').click();
		await page.locator('.window').getByRole('combobox', { name: 'המודל שהסוכן ישתמש בו' }).selectOption('gemma-3-12b');
		await expect.poll(() => read(page.locator('.window [data-memory-bar]'))).toEqual(inRow);
	});

	test('keeps its meaning while the model loads: the pale part fills', async ({ page }) => {
		await openApp(page, 'models');
		const bar = row(page, 'Gemma 3 12B').locator('[data-memory-bar]');
		const before = await read(bar);
		await expect(bar).toHaveAttribute('data-loaded', '0');
		await row(page, 'Gemma 3 12B').getByRole('button', { name: 'טעינה', exact: true }).click();
		await expect(bar).toHaveAttribute('data-loaded', '50');
		await expect(bar).toHaveAttribute('data-loaded', '100');
		expect(await read(bar)).toEqual(before);
	});

	test('a small mixture of experts that fits whole is like any other model', async ({ page }) => {
		const small = { id: 'small-moe', display_name: 'Small MoE', path: 'C:/Models/small-moe.gguf', size_bytes: 4.2 * GB, favorite: false, available: true, missing: false, draft_only: false, metadata: { architecture: 'qwen3moe', expert_count: 64, expert_used_count: 6, resident_bytes: 0.9 * GB, expert_bytes: 3.3 * GB } };
		await openApp(page, 'models', { live: { library: { models: [small], revision: 3, catalog_revision: 1 }, models: { data: [{ id: 'small-moe', status: { value: 'unloaded' } }], stale: false } } });
		const it = row(page, 'Small MoE');
		await expect(it.locator('.fit-tag')).toHaveText('מתאים לזיכרון');
		await expect(it.locator('.fit')).toContainText('מתוך 12GB');
		await expect(it.locator('.fit')).not.toContainText('SSD');
		await expect(it.locator('.mem .past')).toHaveCount(0);
		// The strip has no bar for it, only the word, while it works and after the engine told that it reads nothing from the drive.
		await it.getByRole('button', { name: 'טעינה', exact: true }).click();
		await expect(it.locator('.pill')).toHaveText('טעון');
		const tier = page.locator('.engine-strip [data-strip="tier"]');
		await expect(tier).not.toHaveText('בזיכרון');
		await pushLive(page, { metrics: { models: { 'small-moe': { generating: true, tokens_per_second: 9, engine: true, paging: { enabled: false } } }, memory: { total_bytes: 16 * GB, available_bytes: 6 * GB } } });
		await expect(tier).toHaveText('בזיכרון');
		await expect(tier.locator('.tier')).toBeHidden();
	});

	test('a model that does not fit says what is missing, and loads only after a question', async ({ page }) => {
		const large = { id: 'large', display_name: 'Large 70B', path: 'C:/Models/large.gguf', size_bytes: 20 * GB, favorite: false, available: true, missing: false, draft_only: false, metadata: {} };
		await openApp(page, 'models', { live: { library: { models: [large], revision: 3, catalog_revision: 1 }, models: { data: [{ id: 'large', status: { value: 'unloaded' } }], stale: false } } });
		const it = row(page, 'Large 70B');
		await expect(it.locator('.fit-tag')).toHaveText('לא מתאים למחשב הזה');
		await expect(it.locator('.fit')).toContainText('חסרים 10GB זיכרון');
		await expect(it.locator('[data-memory-bar]')).toHaveAttribute('data-memory-bar', 'memory:100 none');
		await it.getByRole('button', { name: 'טעינה', exact: true }).click();
		const ask = page.getByRole('alertdialog');
		await expect(ask).toContainText('Large 70B לא מתאים למחשב הזה');
		await expect(ask).toContainText('חסרים 10GB זיכרון.');
		expect(await axe(page)).toEqual([]);
		await ask.getByRole('button', { name: 'ביטול' }).click();
		await expect(ask).toBeHidden();
		await expect(it.locator('.pill')).toHaveCount(0);
		await it.getByRole('button', { name: 'טעינה', exact: true }).click();
		await ask.getByRole('button', { name: 'לטעון בכל זאת' }).click();
		await expect(it.locator('.pill')).toHaveText('טעון');
	});
});

test.describe('discover and downloads', () => {
	test('searches Hugging Face, recommends a quantization and downloads it with its parts (wave UI-8.4)', async ({ page }) => {
		await openApp(page, 'discover');
		await expect(page.getByRole('tab', { name: 'גילוי והורדה' })).toHaveAttribute('aria-selected', 'true');
		// Inside discover the header has no button that leads to discover.
		await expect(page.locator('.head-actions').getByRole('button', { name: 'הורדת מודלים' })).toHaveCount(0);
		const box = page.getByRole('textbox', { name: /חיפוש ב-Hugging Face/ });
		await box.fill('qwen4');
		const result = page.locator('.result[data-repo="unsloth/Qwen4-35B-A3B-GGUF"]');
		// Closed, the card says how the recommended version works here, and what comes with it.
		await expect(result.locator('.works').first()).toContainText('דרך SSD');
		await expect(result.locator('.works').first()).toContainText('גרסה מומלצת: UD-IQ4_NL');
		await expect(result.locator('.mtags')).toContainText('הורדות');
		await expect(result.locator('.mtags')).not.toContainText('downloads');
		for (const cap of ['ראייה', 'כלים', 'חשיבה']) await expect(result.locator(`.cap[data-tip="${cap}"]`)).toHaveCount(1);
		await expect(page.locator('.result[data-repo="Qwen/Qwen4-4B-Instruct-GGUF"] .works').first()).toHaveText(/מתאים לזיכרון.*גרסה מומלצת: Q4_K_M/);

		// The switches of the parts are there without opening the card, and the button says the whole size.
		const start = result.getByRole('button', { name: /^הורדה של/ });
		await expect(start).toHaveText('הורדה, 18.4GB');
		const vision = result.getByRole('switch', { name: 'ראייה' });
		await expect(vision).toBeChecked();
		await result.getByRole('combobox', { name: 'גרסת קובץ הראייה' }).selectOption({ label: 'Q8_0 · 460MB' });
		await expect(start).toHaveText('הורדה, 18GB');
		const mtp = result.getByRole('switch', { name: 'האצה' });
		await expect(mtp).not.toBeChecked();
		await mtp.check();
		await expect(start).toHaveText('הורדה, 18.4GB');

		await result.getByRole('button', { name: 'כל הגרסאות של Qwen4 35B-A3B' }).click();
		const version = (quant: string) => result.locator(`tr[data-version="${quant}"]`);
		await expect(result.locator('tbody tr')).toHaveCount(3);
		await expect(version('UD-IQ4_NL')).toContainText('מומלץ');
		// A model in two files is one choice.
		await expect(version('Q8_0')).toContainText('2 קבצים');
		await version('Q3_K_M').getByRole('radio').check();
		await expect(start).toHaveText('הורדה, 15.9GB');
		await start.click();
		await expect(said(page)).toContainText('ההורדה התחילה');
		// The user goes on in the downloads.
		await expect(page).toHaveURL(/#\/discover\/downloads$/);
		await expect(page.getByRole('tab', { name: /הורדות/ })).toHaveAttribute('aria-selected', 'true');
		await expect(page.getByRole('tab', { name: /הורדות/ })).toContainText('1');
		await expect(page.locator('.dl-row')).toContainText('Qwen4-35B-A3B');
		const downloads = await (await page.request.get('/api/downloads')).json();
		expect(downloads.jobs[0].url).toContain('Qwen4-35B-A3B-Q3_K_M.gguf');
		expect(downloads.jobs[0].extra_urls).toEqual([
			'https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/main/mmproj-Q8_0.gguf',
			'https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF/resolve/main/Qwen4-35B-A3B-MTP-Q8_0.gguf'
		]);
		// Without the vision part, only the model downloads.
		await go(page, 'discover');
		await box.fill('qwen4');
		await vision.uncheck();
		await expect(mtp).not.toBeChecked();
		// The first one is still on its way, so the button waits for it.
		await expect(start).toHaveCount(0);
		await expect(result.getByRole('button', { name: 'Qwen4 35B-A3B כבר בהורדה' })).toBeDisabled();
		await page.request.post('/api/downloads/remove', { data: { id: downloads.jobs[0].id } });
		await start.click();
		await expect(page).toHaveURL(/#\/discover\/downloads$/);
		const again = await (await page.request.get('/api/downloads')).json();
		expect(again.jobs[0].extra_urls).toEqual([]);
	});

	test('one box opens a repository, downloads a file link, and explains a bad one (wave UI-8.4)', async ({ page }) => {
		await openApp(page, 'discover');
		const box = page.getByRole('textbox', { name: /חיפוש ב-Hugging Face/ });
		await box.fill('https://hf.co/Qwen/Qwen4-4B-Instruct-GGUF');
		await expect(page.locator('.result[data-repo]')).toHaveCount(1);
		await expect(page.locator('.result[data-repo="Qwen/Qwen4-4B-Instruct-GGUF"]').getByRole('radio')).toHaveCount(2);
		await box.fill('Qwen/Qwen4-4B-Instruct-GGUF');
		await expect(page.locator('.result[data-repo]')).toHaveCount(1);

		await box.fill('https://example.com/model.bin');
		const card = page.locator('[data-link]');
		await expect(card).toContainText('model.bin');
		await card.getByRole('button', { name: 'הורדה' }).click();
		await expect(page.locator('.toast.error')).toContainText('Hugging Face');
		await box.fill('https://huggingface.co/Qwen/Qwen4-4B-Instruct-GGUF/blob/main/Qwen4-4B-Instruct-Q8_0.gguf');
		await expect(card).toContainText('Qwen4-4B-Instruct-Q8_0.gguf');
		await box.press('Enter');
		await expect(said(page)).toContainText('ההורדה התחילה');
		await expect(page).toHaveURL(/#\/discover\/downloads$/);
		await expect(page.locator('.dl-row')).toContainText('Qwen4-4B-Instruct');
		const downloads = await (await page.request.get('/api/downloads')).json();
		expect(downloads.jobs.at(-1).url).toBe('https://huggingface.co/Qwen/Qwen4-4B-Instruct-GGUF/resolve/main/Qwen4-4B-Instruct-Q8_0.gguf');
		expect(await axe(page)).toEqual([]);
	});

	test('when Hugging Face is off, says so and links to the setting', async ({ page }) => {
		await openApp(page, 'models');
		await page.request.post('/api/downloads/settings', { data: { huggingface: false } });
		await page.goto('/#/discover');
		await expect(page.getByText('החיפוש ב-Hugging Face כבוי בהגדרות')).toBeVisible();
		await expect(page.getByRole('textbox', { name: /חיפוש ב-Hugging Face/ })).toBeDisabled();
		await page.getByRole('button', { name: 'הפעלה בהגדרות' }).click();
		await expect(page).toHaveURL(/#\/settings\/storage$/);
		await expect(page.locator('h2')).toHaveText('מודלים ואחסון');
	});

	test('a gated model says how to get access, before and after a download', async ({ page }) => {
		await openApp(page, 'discover');
		await page.getByRole('textbox', { name: /חיפוש ב-Hugging Face/ }).fill('gemma-5');
		const result = page.locator('.result[data-repo="google/gemma-5-1b-it-GGUF"]');
		const callout = result.locator('[data-access="account"]');
		await expect(callout).toContainText('המודל הזה דורש אישור באתר Hugging Face.');
		await expect(callout.getByRole('link', { name: 'פתיחת עמוד המודל' }).or(callout.getByRole('button', { name: 'פתיחת עמוד המודל' }))).toHaveAttribute('href', 'https://huggingface.co/google/gemma-5-1b-it-GGUF');
		await expect(result.getByRole('button', { name: /^הורדה של/ })).toBeDisabled();
		expect(await axe(page)).toEqual([]);
		await callout.getByRole('button', { name: 'חיבור מפתח' }).click();
		await expect(page).toHaveURL(/#\/settings\/storage$/);

		const now = Math.floor(Date.now() / 1000);
		const url = 'https://huggingface.co/google/gemma-5-1b-it-GGUF/resolve/main/gemma-5-1b-it-Q4_0.gguf';
		const jobs = [{ id: 'g', url, filename: 'gemma-5-1b-it-Q4_0.gguf', quant: 'Q4_0', status: 'failed', downloaded_bytes: 0, total_bytes: 0, verified_bytes: 0, bytes_per_second: 0, verify: '', error: 'This model needs approval on Hugging Face.', error_code: 'access-terms', path: '', created_at: now, completed_at: null }];
		await openApp(page, 'discover/downloads', { live: { downloads: { jobs, directory: 'C:/Models' } } });
		const failed = page.locator('.dl-row[data-job="g"]');
		await expect(failed).toContainText('המפתח לא קיבל גישה למודל הזה. אשר את תנאי המודל בעמוד שלו, ונסה שוב.');
		await expect(failed.getByRole('link', { name: 'פתיחת עמוד המודל' }).or(failed.getByRole('button', { name: 'פתיחת עמוד המודל' }))).toHaveAttribute('href', 'https://huggingface.co/google/gemma-5-1b-it-GGUF');
		expect(await axe(page)).toEqual([]);
	});

	test('shows the progress of each download and lets it pause, resume and finish', async ({ page }) => {
		const now = Math.floor(Date.now() / 1000);
		const jobs = [
			{ id: 'a', url: '', filename: 'gemma-4-27b-it-Q4_K_M.gguf', quant: 'Q4_K_M', status: 'downloading', downloaded_bytes: 9.8 * GB, total_bytes: 15.7 * GB, verified_bytes: 0, bytes_per_second: 48 * MB, verify: '', error: '', path: '', created_at: now, completed_at: null },
			{ id: 'b', url: '', filename: 'Qwen3.5-2B-Q4_K_M.gguf', quant: 'Q4_K_M', status: 'completed', downloaded_bytes: 1.3 * GB, total_bytes: 1.3 * GB, verified_bytes: 1.3 * GB, bytes_per_second: 0, verify: 'passed', error: '', path: 'C:/Models/Qwen3.5-2B-Q4_K_M.gguf', created_at: now - 60, completed_at: now - 30 },
			{ id: 'c', url: '', filename: 'broken-Q8_0.gguf', quant: 'Q8_0', status: 'failed', downloaded_bytes: 1 * GB, total_bytes: 2 * GB, verified_bytes: 0, bytes_per_second: 0, verify: 'failed', error: 'mismatch', path: '', created_at: now - 120, completed_at: null }
		];
		await openApp(page, 'discover/downloads', { live: { downloads: { jobs, directory: 'C:/Models' } } });
		await expect(page.getByRole('tab', { name: /הורדות/ })).toHaveAttribute('aria-selected', 'true');
		const running = page.locator('.dl-row[data-job="a"]');
		await expect(running).toContainText('gemma-4-27b-it');
		await expect(running.locator('.prog-meta')).toContainText('9.8GB מתוך 15.7GB · 48MB/s');
		await expect(running.locator('.prog-meta')).toContainText('נותרו כ-3 דקות');
		await expect(running.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '62');
		// One that ended is a model of the library, and is not here.
		await expect(page.locator('.dl-row[data-job="b"]')).toHaveCount(0);
		await expect(page.locator('.dl-row[data-job="c"]')).toContainText('הקובץ לא תאם למקור ולכן נמחק');

		await running.getByRole('button', { name: 'השהיה' }).click();
		await expect(running).toHaveAttribute('data-status', 'paused');
		await expect(running).toContainText('מושהה');
		await running.getByRole('button', { name: 'המשך' }).click();
		await expect(running).toHaveAttribute('data-status', 'downloading');
		await expect(page.locator('.dl-row[data-job="c"]').getByRole('button', { name: 'ניסיון נוסף' })).toBeVisible();
		await expect(page.locator('.dl-row')).toHaveCount(2);
		await running.getByRole('button', { name: 'ביטול ההורדה של gemma-4-27b-it' }).click();
		await expect(toast(page)).toContainText('ההורדה בוטלה');
		await expect(page.locator('.dl-row')).toHaveCount(1);
	});

	test('the tabs move with the arrow keys', async ({ page }) => {
		await openApp(page, 'models');
		await page.getByRole('tab', { name: 'הספרייה שלי' }).focus();
		await page.keyboard.press('ArrowLeft');
		await expect(page).toHaveURL(/#\/discover$/);
		await expect(page.getByRole('tab', { name: 'גילוי והורדה' })).toBeFocused();
		await page.keyboard.press('ArrowRight');
		await expect(page).toHaveURL(/#\/models$/);
	});
});

test.describe('model page', () => {
	test('speculative decoding is one menu: MTP from a file, a checked draft model, and n-gram kinds (wave UI-8.4)', async ({ page }) => {
		await openApp(page, 'models/qwen3-30b-a3b');
		await moreSettings(page);
		const menu = page.getByRole('combobox', { name: 'האצת הכתיבה' });
		await expect(menu.locator('option')).toHaveText(['כבוי', 'MTP (קובץ נפרד)', 'מודל טיוטה (Draft model)', 'EAGLE-3', 'DFlash', 'DFlash 2', 'DSpark', 'LiliCorr', 'N-gram (בלי מודל נוסף)']);
		// The old switches and the "draft-" names are gone from the basic level.
		await expect(page.getByText('draft-mtp')).toHaveCount(0);

		await menu.selectOption({ label: 'מודל טיוטה (Draft model)' });
		await expect.poll(async () => (await profileOf(page, 'qwen3-30b-a3b')).profile.speculative_types).toBe('draft-simple');
		expect((await profileOf(page, 'qwen3-30b-a3b')).profile.mtp_model).toBe('C:/Models/Qwen3-0.6B-Q8_0.gguf');
		await expect(page.getByRole('combobox', { name: 'קובץ הטיוטה' })).toContainText('Qwen3 0.6B');
		await expect(page.getByText('ברשימה רק מודלים קטנים שאוצר המילים שלהם זהה')).toBeVisible();

		// MTP from a separate file next to the model: the file is chosen by itself.
		await menu.selectOption({ label: 'MTP (קובץ נפרד)' });
		await expect.poll(async () => (await profileOf(page, 'qwen3-30b-a3b')).profile.mtp_enabled).toBe(true);
		const mtp = (await profileOf(page, 'qwen3-30b-a3b')).profile;
		expect(mtp.speculative_types).toBe('');
		expect(mtp.mtp_model).toBe('C:/Models/mtp-Qwen3-30B-A3B.gguf');

		await menu.selectOption({ label: 'N-gram (בלי מודל נוסף)' });
		await expect.poll(async () => (await profileOf(page, 'qwen3-30b-a3b')).profile.speculative_types).toBe('ngram-simple');
		await page.getByRole('combobox', { name: 'סוג ה-N-gram' }).selectOption({ label: 'N-gram משתנה (mod)' });
		await expect.poll(async () => (await profileOf(page, 'qwen3-30b-a3b')).profile.speculative_types).toBe('ngram-mod');
		await expect(page.getByText('טוב לעריכת קוד ולהעתקה')).toBeVisible();

		// EAGLE-3 needs its own file: with no file and the picker closed, nothing changes.
		await menu.selectOption({ label: 'EAGLE-3' });
		await expect(menu).toHaveValue('ngram');
		expect((await profileOf(page, 'qwen3-30b-a3b')).profile.speculative_types).toBe('ngram-mod');
		await nextPick(page, 'D:/Drafts/eagle3-qwen3.gguf');
		await menu.selectOption({ label: 'EAGLE-3' });
		await expect.poll(async () => (await profileOf(page, 'qwen3-30b-a3b')).profile.speculative_types).toBe('draft-eagle3');
		expect((await profileOf(page, 'qwen3-30b-a3b')).profile.mtp_model).toBe('D:/Drafts/eagle3-qwen3.gguf');
	});

	test('MTP in the model file and in a separate file are both offered (wave UI-8.4)', async ({ page }) => {
		await openApp(page, 'models');
		const library = await (await page.request.get('/api/library')).json();
		const models = library.models.map((model: { id: string; metadata: object }) => (model.id === 'qwen3-30b-a3b' ? { ...model, metadata: { ...model.metadata, supports_mtp: true } } : model));
		await pushLive(page, { library: { ...library, models } });
		await go(page, 'models/qwen3-30b-a3b');
		await moreSettings(page);
		const menu = page.getByRole('combobox', { name: 'האצת הכתיבה' });
		await menu.selectOption({ label: 'MTP (מובנה במודל)' });
		await expect.poll(async () => (await profileOf(page, 'qwen3-30b-a3b')).profile.mtp_enabled).toBe(true);
		expect((await profileOf(page, 'qwen3-30b-a3b')).profile.mtp_model).toBe('');
		const source = page.getByRole('combobox', { name: 'מקור ה-MTP' });
		await expect(source.locator('option')).toHaveText(['מובנה בקובץ המודל', /mtp-Qwen3-30B-A3B\.gguf/]);
		await source.selectOption({ index: 1 });
		await expect.poll(async () => (await profileOf(page, 'qwen3-30b-a3b')).profile.mtp_model).toBe('C:/Models/mtp-Qwen3-30B-A3B.gguf');
		await source.selectOption({ index: 0 });
		await expect.poll(async () => (await profileOf(page, 'qwen3-30b-a3b')).profile.mtp_model).toBe('');

		// A model with no MTP and no draft file does not offer them.
		await go(page, 'models/gemma-3-12b');
		await expect(page.getByRole('combobox', { name: 'האצת הכתיבה' }).locator('option', { hasText: 'MTP' })).toHaveCount(0);
		await expect(page.getByRole('combobox', { name: 'האצת הכתיבה' }).locator('option', { hasText: 'מודל טיוטה' })).toHaveCount(0);
	});

	test('opens from the library with its details, fit and state', async ({ page }) => {
		await openApp(page, 'models', { level: 'advanced', live: loaded() });
		await row(page, 'Qwen3 30B A3B').getByRole('link', { name: 'Qwen3 30B A3B' }).click();
		await expect(page).toHaveURL(/#\/models\/qwen3-30b-a3b$/);
		await expect(page.locator('h1:visible')).toContainText('Qwen3 30B A3B');
		await expect(page.locator('.path-chip')).toContainText('C:/Models/Qwen3-30B-A3B-Q4_K_M.gguf');
		await expect(page.getByRole('heading', { name: 'הגדרות עיקריות' })).toBeVisible();
		await expect(page.getByRole('heading', { name: /הזרמת מומחים/ })).toHaveCount(0);
		await moreSettings(page);
		await expect(page.getByRole('heading', { name: /הזרמת מומחים/ })).toBeVisible();
		await expect(page.getByText('איך המודל נטען')).toBeVisible();
		// The name of the window has the model too.
		await expect(page).toHaveTitle('מודלים · Qwen3 30B A3B - Spark Edge');
	});

	test('the back arrow in the title goes back to the models, and points to the start of the line (wave UI-8.2)', async ({ page }) => {
		await openApp(page, 'models/qwen3-30b-a3b', { live: loaded() });
		const back = page.locator('.mhead').getByRole('link', { name: 'חזרה למודלים' });
		await expect(back).toBeVisible();
		// Hebrew reads from the right, so the arrow points right: the icon is mirrored.
		await expect(back.locator('svg')).toHaveCSS('transform', 'matrix(-1, 0, 0, 1, 0, 0)');
		// The arrow is the first thing in the head: to the right of the title in Hebrew.
		const [arrow, title] = await Promise.all([back.boundingBox(), page.locator('.mhead h1').boundingBox()]);
		expect(arrow!.x).toBeGreaterThan(title!.x + title!.width - 1);
		await back.click();
		await expect(page).toHaveURL(/#\/models$/);
	});

	test('Alt and the arrow to the start of the line go back, by key position, in Hebrew and in English (wave UI-8.2)', async ({ page }) => {
		await openApp(page, 'models/qwen3-30b-a3b', { live: loaded() });
		// The left arrow does nothing in Hebrew: it points forward.
		await page.keyboard.press('Alt+ArrowLeft');
		await expect(page).toHaveURL(/#\/models\/qwen3-30b-a3b$/);
		await page.keyboard.press('Alt+ArrowRight');
		await expect(page).toHaveURL(/#\/models$/);
		await openApp(page, 'models/qwen3-30b-a3b', { live: loaded(), locale: 'en' });
		await expect(page.locator('.mhead').getByRole('link', { name: 'Back to models' })).toBeVisible();
		await page.keyboard.press('Alt+ArrowRight');
		await expect(page).toHaveURL(/#\/models\/qwen3-30b-a3b$/);
		await page.keyboard.press('Alt+ArrowLeft');
		await expect(page).toHaveURL(/#\/models$/);
	});

	for (const [level, gpu, threads] of [
		['basic', 0, 0],
		['advanced', 1, 0],
		['developer', 1, 1]
	] as [Level, number, number][]) {
		test(`shows the settings of the ${level} level`, async ({ page }) => {
			await openApp(page, 'models/qwen3-30b-a3b', { level });
			await expect(page.getByRole('combobox', { name: 'אורך הקשר' })).toBeVisible();
			await moreSettings(page);
			await expect(page.getByText('שכבות בכרטיס המסך (GPU layers)')).toHaveCount(gpu);
			await expect(page.getByText('מעבדים לחישוב (threads)')).toHaveCount(threads);
		});
	}

	test('saves a setting, which comes into effect on the next load', async ({ page }) => {
		await openApp(page, 'models/gemma-3-12b', { level: 'advanced' });
		await headMenu(page);
		await expect(page.getByRole('menuitem', { name: 'חזרה לברירות המחדל' })).toBeDisabled();
		await page.keyboard.press('Escape');
		await page.getByRole('combobox', { name: 'אורך הקשר' }).selectOption('32768');
		await expect.poll(async () => (await profileOf(page, 'gemma-3-12b')).profile.ctx_size).toBe(32768);
		const saved = await profileOf(page, 'gemma-3-12b');
		expect(saved.profile.context_mode).toBe('manual');
		// Not loaded: nothing to reload, so no banner.
		await expect(page.locator('.banner')).toHaveCount(0);
		await headMenu(page);
		await page.getByRole('menuitem', { name: 'חזרה לברירות המחדל' }).click();
		await expect(said(page)).toContainText('ההגדרות חזרו לברירות המחדל');
		await expect.poll(async () => (await profileOf(page, 'gemma-3-12b')).is_override).toBe(false);
		await expect(page.getByRole('combobox', { name: 'אורך הקשר' })).toHaveValue('auto');
	});

	test('a change to a loaded model offers to reload now, or to discard it', async ({ page }) => {
		await openApp(page, 'models/gemma-3-12b', { level: 'advanced' });
		// "Reload" is only there for a loaded model (wave UI-8.4).
		await headMenu(page);
		await expect(page.getByRole('menuitem', { name: 'חזרה לברירות המחדל' })).toBeVisible();
		await expect(page.getByRole('menuitem', { name: 'טעינה מחדש' })).toHaveCount(0);
		await page.keyboard.press('Escape');
		await page.locator('.side').getByRole('button', { name: 'טעינה', exact: true }).click();
		await expect(page.locator('.side .live-dot, .side .pill-live').first()).toBeVisible();
		await expect(page.locator('.hex-tile.live')).toHaveCount(0);
		await headMenu(page);
		await expect(page.getByRole('menuitem', { name: 'טעינה מחדש' })).toBeVisible();
		await page.keyboard.press('Escape');
		await page.getByRole('slider', { name: 'עומק חשיבה כברירת מחדל' }).press('End')
		await page.getByRole('slider', { name: 'עומק חשיבה כברירת מחדל' }).press('ArrowRight');
		await expect(page.locator('.banner')).toContainText('הם ייכנסו לתוקף בטעינה הבאה');
		await page.getByRole('button', { name: 'ביטול השינויים' }).click();
		await expect(said(page)).toContainText('השינויים בוטלו');
		await expect(page.locator('.banner')).toHaveCount(0);
		await expect(page.getByRole('slider', { name: 'עומק חשיבה כברירת מחדל' })).toHaveAttribute('aria-valuetext', /^ברירת המחדל/);

		await page.getByRole('slider', { name: 'עומק חשיבה כברירת מחדל' }).press('Home');
		await page.getByRole('slider', { name: 'עומק חשיבה כברירת מחדל' }).press('ArrowLeft');
		await page.getByRole('button', { name: 'לטעון מחדש עכשיו' }).click();
		await expect(said(page)).toContainText('ההגדרות החדשות פעילות');
		await expect(page.locator('.banner')).toHaveCount(0);
	});

	test('the expert cache takes a fixed size, on a scale that does not move with the free memory', async ({ page }) => {
		const memory = (cache_mib: number) => page.request.post('/api/test/plan', { data: { cache_mib, cache_recommended_mib: cache_mib, cache_room_mib: cache_mib, memory_budget_mib: cache_mib + 2048 } });
		await openApp(page, 'models/qwen3-30b-a3b', { level: 'advanced' });
		await moreSettings(page);
		const cache = page.locator('.srow').filter({ hasText: 'מטמון מומחים בזיכרון' });
		const field = cache.getByRole('textbox');
		const slider = cache.getByRole('slider');
		// Automatic: the size that the plan gives, and nothing to set.
		await expect(cache.getByRole('button', { name: 'אוטומטי' })).toHaveAttribute('aria-pressed', 'true');
		await expect(cache).toContainText('הגודל עכשיו: 2.3GB');
		await expect(slider).toHaveCount(0);

		await cache.getByRole('button', { name: 'גודל קבוע' }).click();
		await expect(field).toHaveValue('2.3');
		await expect(cache).toContainText('אפשר לבחור בין 1.1GB ל-11.6GB');
		await field.fill('5');
		await field.press('Enter');
		await expect(slider).toHaveValue('5');
		await expect(cache.locator('.over')).toContainText('יותר מהזיכרון שפנוי עכשיו למומחים (2.3GB)');
		await expect.poll(async () => (await profileOf(page, 'qwen3-30b-a3b')).profile).toMatchObject({ cache_mode: 'fixed', cache: 5120, memory_mode: 'auto' });

		// A size outside the scale goes back to the saved one.
		await field.fill('40');
		await field.press('Enter');
		await expect(field).toHaveValue('5');

		// Much less memory is free, then much more: the same size at the same place.
		for (const free of [64, 9000]) {
			await memory(free);
			await page.reload();
			await moreSettings(page);
			await expect(cache).toContainText(free === 64 ? 'מומלץ עכשיו: 64MB' : 'מומלץ עכשיו: 8.8GB');
			await expect(field).toHaveValue('5');
			await expect(slider).toHaveValue('5');
			expect([await slider.getAttribute('min'), await slider.getAttribute('max')]).toEqual(['1.1', '11.6']);
		}
		await expect(cache.locator('.over')).toHaveCount(0);

		// Back to automatic.
		await cache.getByRole('button', { name: 'אוטומטי' }).click();
		await expect(slider).toHaveCount(0);
		expect((await profileOf(page, 'qwen3-30b-a3b')).profile.cache_mode).toBe('auto');
	});

	test('the cache slider stays under the pointer while an earlier size is saved', async ({ page }) => {
		await openApp(page, 'models/qwen3-30b-a3b', { level: 'advanced' });
		await moreSettings(page);
		const cache = page.locator('.srow').filter({ hasText: 'מטמון מומחים בזיכרון' });
		await cache.getByRole('button', { name: 'גודל קבוע' }).click();
		const slider = cache.getByRole('slider');
		const field = cache.getByRole('textbox');
		await expect(slider).toHaveValue('2.3');
		// Every save takes a moment, as on a busy computer.
		await page.route('**/api/model-profile', async (route) => {
			if (route.request().method() === 'POST') await new Promise((done) => setTimeout(done, 400));
			await route.continue();
		});
		await slider.focus();
		await page.keyboard.press('PageUp');
		const first = await slider.inputValue();
		await page.keyboard.press('PageUp');
		const second = await slider.inputValue();
		expect(Number(second)).toBeGreaterThan(Number(first));
		// The answer with the first size arrives while the second one waits.
		const seen: string[] = [];
		for (let at = 0; at < 12; at++) {
			seen.push(await slider.inputValue());
			await page.waitForTimeout(100);
		}
		expect(new Set(seen)).toEqual(new Set([second]));
		await expect(field).toHaveValue(second);
		expect((await profileOf(page, 'qwen3-30b-a3b')).profile.cache).toBe(Math.round(Number(second) * 1024));
	});

	test('a fixed cache of a loaded model changes without a reload', async ({ page }) => {
		await openApp(page, 'models/qwen3-30b-a3b', { level: 'advanced', live: { metrics: loaded().metrics } });
		await moreSettings(page);
		const cache = page.locator('.srow').filter({ hasText: 'מטמון מומחים בזיכרון' });
		const apply = cache.getByRole('button', { name: 'להחיל עכשיו, בלי טעינה מחדש' });
		await cache.getByRole('button', { name: 'גודל קבוע' }).click();
		await page.locator('.side').getByRole('button', { name: 'טעינה', exact: true }).click();
		await expect(cache).toContainText('בשימוש 6GB מתוך 6GB');
		await expect(apply).toHaveCount(0);
		await cache.getByRole('textbox').fill('3.5');
		await cache.getByRole('textbox').press('Enter');
		await expect(page.locator('.banner')).toBeVisible();
		await apply.click();
		await expect(said(page)).toContainText('הגודל החדש של המטמון ייכנס לתוקף לפני המילה הבאה');
		await expect(page.locator('.banner')).toHaveCount(0);
		await expect(apply).toHaveCount(0);
		expect((await profileOf(page, 'qwen3-30b-a3b')).applied_profile.cache).toBe(3584);
	});

	test('a change from another window is loaded instead of overwritten', async ({ page }) => {
		await openApp(page, 'models/gemma-3-12b', { level: 'advanced' });
		await expect(page.getByRole('slider', { name: 'עומק חשיבה כברירת מחדל' })).toHaveAttribute('aria-valuetext', /^ברירת המחדל/);
		const before = await profileOf(page, 'gemma-3-12b');
		await page.request.post('/api/model-profile', { data: { model: 'gemma-3-12b', profile: { reasoning: 'high' }, revision: before.revision } });
		await page.getByRole('combobox', { name: 'אורך הקשר' }).selectOption('16384');
		// The row that was changed says that nothing was saved, and why.
		const lost = page.locator('.srow').filter({ has: page.getByRole('combobox', { name: 'אורך הקשר' }) }).getByRole('button', { name: 'לא נשמר' });
		await expect(lost).toHaveAttribute('data-tip', /ההגדרות השתנו בחלון אחר/);
		await expect(page.getByRole('slider', { name: 'עומק חשיבה כברירת מחדל' })).toHaveAttribute('aria-valuetext', /^גבוה/);
		expect((await profileOf(page, 'gemma-3-12b')).profile.ctx_size).toBe(8192);
	});

	test('a failed load says why, for each reason', async ({ page }) => {
		const reasons = [
			[{ code: 'architecture', detail: 'lalma' }, 'המנוע לא מכיר את סוג המודל הזה (lalma). צריך גרסת מנוע חדשה יותר.'],
			[{ code: 'memory', detail: '' }, 'אין מספיק זיכרון.'],
			[{ code: 'file', detail: '' }, 'הקובץ חסר או שאי אפשר לקרוא אותו.'],
			[{ code: 'setting', detail: 'MTP' }, 'ההגדרה MTP לא מתאימה למודל.'],
			[{ code: 'setting', detail: '' }, 'אחת ההגדרות לא מתאימה למודל.'],
			[{ code: 'other', detail: '' }, 'המנוע עצר בזמן הטעינה.']
		] as const;
		await openApp(page, 'models/gemma-3-12b', { level: 'advanced' });
		const status = await (await page.request.get('/api/status')).json();
		for (const [reason, text] of reasons) {
			const failure = { ...reason, text: 'load failed', lines: ['llama_model_load: error loading model'], exit_code: 1, at_ms: Date.now() };
			await pushLive(page, {
				models: { data: [{ id: 'gemma-3-12b', status: { value: 'unloaded', failed: true, exit_code: 1 }, sparkmoe: { failure } }], stale: false },
				status: { ...status, last_failure: 'gemma-3-12b' }
			});
			await expect(page.locator(`[data-failure="${reason.code}"]`)).toHaveText(text);
		}
		await page.getByRole('button', { name: 'פרטים' }).first().click();
		await expect(page.locator('.failure-log')).toContainText('llama_model_load: error loading model');
		expect(await axe(page)).toEqual([]);
	});

	test('a model that crashed says so, and offers a careful load and the settings that worked', async ({ page }) => {
		await openApp(page, 'models/gemma-3-12b', { level: 'advanced' });
		const status = await (await page.request.get('/api/status')).json();
		const failure = { code: 'other', text: 'exit code 5', lines: ['GGML_ASSERT failed'], exit_code: 5, at_ms: Date.now(), crashed: true };
		const crashed = (count: number, safe: boolean) => ({
			models: { data: [{ id: 'gemma-3-12b', status: { value: 'unloaded', failed: true, crashed: true, exit_code: 5 }, sparkmoe: { failure, crashes: { count, safe_mode: safe, at_ms: Date.now(), exit_code: 5, known_good: safe } } }], stale: false },
			status: { ...status, last_failure: 'gemma-3-12b' }
		});
		const side = page.locator('.side');
		await pushLive(page, crashed(1, false));
		await expect(side.locator('[data-failure]')).toHaveText('המודל קרס באמצע העבודה, ונטען שוב מעצמו.');
		await expect(page.locator('footer, .strip').first()).toContainText('המודל קרס');
		await expect(side.getByRole('button', { name: 'חזרה להגדרות שעבדו' })).toHaveCount(0);
		await pushLive(page, crashed(3, true));
		await expect(side.locator('[data-failure]')).toHaveText('המודל קרס שלוש פעמים, ולכן הוא לא נטען שוב מעצמו.');
		await expect(side.getByRole('button', { name: 'טעינה', exact: true })).toBeVisible();
		expect(await axe(page)).toEqual([]);
		const asked = page.waitForRequest((request) => request.url().endsWith('/api/models/recover'));
		await side.getByRole('button', { name: 'טעינה זהירה' }).click();
		expect((await asked).postDataJSON()).toEqual({ model: 'gemma-3-12b', how: 'careful' });
		await expect(side.locator('[data-careful]')).toContainText('המודל נטען בזהירות');
		await side.getByRole('button', { name: 'לטעון כרגיל' }).click();
		await expect(side.locator('[data-careful]')).toHaveCount(0);
		// It is loaded before it crashes again, else the load would come after the crash.
		await expect(side.locator('[data-failure]')).toHaveCount(0);
		await expect.poll(async () => (await (await page.request.get('/api/test/state')).json()).models.data.find((model: { id: string }) => model.id === 'gemma-3-12b')?.status.value).toBe('loaded');
		await pushLive(page, crashed(3, true));
		const back = page.waitForRequest((request) => request.url().endsWith('/api/models/recover'));
		await side.getByRole('button', { name: 'חזרה להגדרות שעבדו' }).click();
		expect((await back).postDataJSON()).toEqual({ model: 'gemma-3-12b', how: 'known-good' });
	});

	test('an unknown model says so and leads back to the library', async ({ page }) => {
		await openApp(page, 'models');
		await page.goto('/#/models/not-a-model');
		await expect(page.getByText('המודל לא נמצא בספרייה')).toBeVisible();
		await page.getByRole('link', { name: 'חזרה לספרייה' }).click();
		await expect(page).toHaveURL(/#\/models$/);
	});

	test('reload from the command palette loads the model again', async ({ page }) => {
		await openApp(page, 'models', { live: loaded() });
		await page.keyboard.press('Control+k');
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('טעינה מחדש');
		await page.keyboard.press('Enter');
		await expect(toast(page)).toContainText('טוען את Qwen3 30B A3B');
		await expect(row(page, 'Qwen3 30B A3B').locator('.pill')).toHaveText('טעון');
	});
});

test.describe('settings: models and storage', () => {
	test('the settings open on General, and every topic has its settings (wave UI-8.2)', async ({ page }) => {
		await openApp(page, 'settings');
		await expect(page.getByRole('link', { name: 'כללי' })).toHaveAttribute('aria-current', 'page');
		await expect(page.locator('h2')).toHaveText('כללי');
		await expect(page.getByText('רמת פירוט', { exact: true })).toBeVisible();
		await page.getByRole('link', { name: 'מראה' }).click();
		await expect(page.locator('h2')).toHaveText('מראה');
		await expect(page.getByText('גודל הטקסט בשיחה')).toBeVisible();
		await page.getByRole('link', { name: 'מודלים ואחסון' }).click();
		await expect(page).toHaveURL(/#\/settings\/storage$/);
		await expect(page.getByRole('link', { name: 'מודלים ואחסון' })).toHaveAttribute('aria-current', 'page');
	});

	test('the search finds a topic by a setting in it', async ({ page }) => {
		await openApp(page, 'settings');
		const search = page.getByRole('textbox', { name: 'חיפוש הגדרה' }).or(page.getByRole('searchbox', { name: 'חיפוש הגדרה' }));
		await search.fill('תיקיית ההורדות');
		await expect(page.locator('.snav-item')).toHaveText(['מודלים ואחסון']);
		await search.fill('אין כזה');
		await expect(page.locator('.snav-item')).toHaveCount(0);
		await expect(page.getByText('אין הגדרה בשם הזה.')).toBeVisible();
	});

	test('shows the drive, the folders and the download settings', async ({ page }) => {
		await openApp(page, 'settings/storage');
		await expect(page.locator('.drive h3')).toHaveText('מקום בכונן C:');
		await expect(page.locator('.drive')).toContainText('26.5GB');
		await expect(page.locator('.drive')).toContainText('3.2GB');
		await expect(page.locator('.drive')).toContainText('48MB');
		await expect(page.locator('.drive')).toContainText('פנויים בכונן: 380GB מתוך 512GB.');
		await expect(page.locator('.srow').filter({ hasText: 'C:/Models' }).first()).toContainText('3 מודלים · נסרקת אוטומטית');
		// The account needs the advanced level.
		await expect(page.getByText('חשבון Hugging Face')).toHaveCount(0);
	});

	test('rescans, adds and removes a model folder', async ({ page }) => {
		await openApp(page, 'settings/storage');
		await page.getByRole('button', { name: 'סריקה מחדש' }).click();
		await expect(toast(page)).toContainText('נבדקה תיקייה אחת. לא נמצאו מודלים חדשים.');
		await nextPick(page, 'D:/More');
		await page.getByRole('button', { name: 'בחירת תיקייה' }).click();
		await expect(said(page)).toContainText('התיקייה נוספה. נמצא בה מודל אחד.');
		const added = page.locator('.srow').filter({ hasText: 'D:/More' });
		await expect(added).toHaveCount(1);
		await added.getByRole('button', { name: 'הסרת התיקייה מהרשימה' }).click();
		await expect(said(page)).toContainText('הקבצים נשארו בכונן');
		await expect(added).toHaveCount(0);
	});

	test('changes the download folder and the download switches', async ({ page }) => {
		await openApp(page, 'settings/storage');
		await nextPick(page, 'D:/Downloads');
		await page.getByRole('button', { name: 'שינוי' }).click();
		await expect(page.locator('.srow').filter({ hasText: 'תיקיית ההורדות' })).toContainText('D:/Downloads');
		await page.getByRole('switch', { name: 'בדיקת הקובץ אחרי הורדה' }).or(page.getByRole('checkbox', { name: 'בדיקת הקובץ אחרי הורדה' })).click({ force: true });
		await expect.poll(async () => (await (await page.request.get('/api/downloads/settings')).json()).verify).toBe(false);
	});

	test('connects and disconnects a Hugging Face account at the advanced level', async ({ page }) => {
		await openApp(page, 'settings/storage', { level: 'advanced' });
		const token = page.getByLabel('מפתח של Hugging Face');
		await expect(page.getByRole('button', { name: 'חיבור' })).toBeDisabled();
		await token.fill('not-a-token');
		await page.getByRole('button', { name: 'חיבור' }).click();
		await expect(page.locator('.toast.error')).toContainText('hf_');
		await token.fill('hf_abcdefghijklmnopqrstuvwxyz');
		await page.getByRole('button', { name: 'חיבור' }).click();
		await expect(said(page)).toContainText('החשבון חובר');
		await expect(page.getByText('מחובר בתור test-user')).toBeVisible();
		await page.getByRole('button', { name: 'ניתוק' }).click();
		await expect(said(page)).toContainText('החשבון נותק');
	});

	test('the chat cache on the drive: limit, clear, and a restart to apply', async ({ page }) => {
		await openApp(page, 'settings/storage');
		await expect(page.locator('.srow').filter({ hasText: 'מקום מקסימלי' })).toContainText('בשימוש 3.2GB מתוך 16GB');
		const max = page.getByRole('textbox', { name: 'מקום מקסימלי בגיגה-בייט' }).or(page.getByRole('spinbutton', { name: 'מקום מקסימלי בגיגה-בייט' }));
		await max.fill('32');
		await max.press('Enter');
		await expect(page.locator('.srow').filter({ hasText: 'מקום מקסימלי' })).toContainText('מתוך 32GB');
		await expect(page.locator('.banner')).toContainText('ייכנס לתוקף כששרת המודלים יופעל מחדש');
		await page.getByRole('button', { name: 'הפעלה מחדש עכשיו' }).click();
		await expect(toast(page)).toContainText('שרת המודלים מופעל מחדש');
		await expect(page.locator('.banner')).toHaveCount(0);
		await page.getByRole('button', { name: 'ניקוי' }).click();
		await expect(toast(page)).toContainText('מטמון השיחות נוקה. פונו 3.2GB.');
		await expect(page.getByRole('button', { name: 'ניקוי' })).toBeDisabled();
	});

	test('turning off Hugging Face is saved for the discover tab', async ({ page }) => {
		await openApp(page, 'settings/storage');
		await page.getByRole('switch', { name: 'חיפוש ופרטים מ-Hugging Face' }).or(page.getByRole('checkbox', { name: 'חיפוש ופרטים מ-Hugging Face' })).click({ force: true });
		await expect.poll(async () => (await (await page.request.get('/api/downloads/settings')).json()).huggingface).toBe(false);
		await page.goto('/#/discover');
		await expect(page.getByText('החיפוש ב-Hugging Face כבוי בהגדרות')).toBeVisible();
	});
});

test.describe('accessibility of the models screens (axe, WCAG 2.2 AA)', () => {
	for (const theme of ['light', 'dark'] as const) {
		test(`library, discover, downloads, model page and storage, ${theme} theme`, async ({ page }) => {
			const now = Math.floor(Date.now() / 1000);
			const jobs = [
				{ id: 'a', url: '', filename: 'gemma-4-27b-it-Q4_K_M.gguf', quant: 'Q4_K_M', status: 'downloading', downloaded_bytes: 9.8 * GB, total_bytes: 15.7 * GB, verified_bytes: 0, bytes_per_second: 48 * MB, verify: '', error: '', path: '', created_at: now, completed_at: null },
				{ id: 'b', url: '', filename: 'Qwen3.5-2B-Q4_K_M.gguf', quant: 'Q4_K_M', status: 'completed', downloaded_bytes: 1.3 * GB, total_bytes: 1.3 * GB, verified_bytes: 1.3 * GB, bytes_per_second: 0, verify: 'passed', error: '', path: '', created_at: now - 60, completed_at: now - 30 }
			];
			await openApp(page, 'models', { level: 'developer', theme, live: { ...loaded(), downloads: { jobs, directory: 'C:/Models' } } });
			expect(await axe(page), 'library').toEqual([]);
			await page.getByRole('button', { name: 'רשת' }).click();
			expect(await axe(page), 'grid').toEqual([]);
			await page.getByRole('button', { name: 'הוספה מהמחשב' }).click();
			await expect(page.getByRole('dialog')).toBeVisible();
			expect(await axe(page), 'add sheet').toEqual([]);
			await page.keyboard.press('Escape');
			await page.goto('/#/discover');
			await page.getByRole('textbox', { name: /חיפוש ב-Hugging Face/ }).fill('qwen4');
			await expect(page.locator('.result .works').first()).toBeVisible();
			expect(await axe(page), 'discover').toEqual([]);
			await page.locator('.result .versions').first().click();
			await expect(page.locator('.result tbody tr')).toHaveCount(3);
			expect(await axe(page), 'all versions').toEqual([]);
			await page.goto('/#/discover/downloads');
			await expect(page.locator('.dl-row')).toHaveCount(1);
			expect(await axe(page), 'downloads').toEqual([]);
			await page.goto('/#/models/qwen3-30b-a3b');
			await expect(page.getByRole('heading', { name: 'יכולות המודל' })).toBeVisible();
			expect(await axe(page), 'model page').toEqual([]);
			await moreSettings(page);
			await expect(page.getByRole('heading', { name: /הזרמת מומחים/ })).toBeVisible();
			expect(await axe(page), 'model page').toEqual([]);
			await page.goto('/#/settings/storage');
			await expect(page.locator('h2')).toHaveText('מודלים ואחסון');
			expect(await axe(page), 'storage').toEqual([]);
		});
	}

	test('the models screens in English run left to right', async ({ page }) => {
		await openApp(page, 'models/qwen3-30b-a3b', { locale: 'en', level: 'developer' });
		await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
		await moreSettings(page);
		expect(await axe(page), 'model page').toEqual([]);
		await page.goto('/#/settings/storage');
		await expect(page.locator('h2')).toHaveText('Models and storage');
		await expect(page.locator('.drive h3')).toHaveText('Space on drive C:');
		expect(await axe(page), 'storage').toEqual([]);
	});
});

test('the models screens show no errors in the console', async ({ page }) => {
	const errors: string[] = [];
	page.on('console', (message) => {
		if (message.type() === 'error') errors.push(message.text());
	});
	page.on('pageerror', (error) => errors.push(error.message));
	await openApp(page, 'models', { level: 'developer', live: loaded() });
	// Moves as a link in the app does: an address set by hand can meet the router while it still handles the last one.
	const ready: [string, string][] = [
		['discover', '#models-tab-discover[aria-selected="true"]'],
		['discover/downloads', '#models-tab-downloads[aria-selected="true"]'],
		['models/qwen3-30b-a3b', '.mhead h1:has-text("Qwen3 30B A3B")'],
		['models/gemma-3-12b', '.mhead h1:has-text("Gemma 3 12B")'],
		['settings/storage', '[data-panel="storage"]'],
		['settings/about', '[data-panel="about"]']
	];
	for (const [route, shown] of ready) {
		await go(page, route);
		await expect(page.locator(shown), route).toBeVisible();
	}
	expect(errors).toEqual([]);
});
