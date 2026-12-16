// Wave UI-3: the models area (library, discover, downloads), the model page and the "Models and storage" settings,
// against the test manager in server.mjs and models-server.mjs.
import { expect, test, type Page } from '@playwright/test';
import { axe, go, openApp, pushLive, type Level } from './helpers';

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
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });
const toast = (page: Page) => page.locator('.toast');

async function nextPick(page: Page, path: string) {
	await page.request.post('/api/test/browse', { data: { cancelled: false, path } });
}

async function profileOf(page: Page, model: string) {
	return (await page.request.get(`/api/model-profile?model=${model}`)).json();
}

test.describe('library', () => {
	test('lists the models with their size, fit and state, without draft models', async ({ page }) => {
		await openApp(page, 'models');
		await expect(page.locator('h1')).toHaveText('מודלים');
		await expect(page.locator('.page-sub')).toHaveText('2 מודלים · 25.9GB בכונן');
		await expect(rows(page)).toHaveCount(2);
		// The favorite comes first while nothing was used yet.
		await expect(rows(page).nth(0)).toContainText('Qwen3 30B A3B');
		await expect(row(page, 'Qwen3 30B A3B')).toContainText('דרך SSD');
		await expect(row(page, 'Qwen3 30B A3B')).toContainText('Q4_K_M');
		await expect(row(page, 'Qwen3 30B A3B')).toContainText('כבוי');
		await expect(row(page, 'Gemma 3 12B')).toContainText('נכנס בנוחות');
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
		await row(page, 'Gemma 3 12B').getByRole('button', { name: 'טעינה' }).click();
		await expect(toast(page)).toContainText('Gemma 3 12B נטען');
		await expect(row(page, 'Gemma 3 12B').locator('.pill')).toHaveText('טעון');
		// A loaded model offers a chat: a new conversation with this model.
		await row(page, 'Gemma 3 12B').getByRole('button', { name: 'שיחה' }).click();
		await expect(page).toHaveURL(/#\/chat$/);
		await expect(page.locator('.chat-head .model-chip')).toContainText('Gemma 3 12B');
	});

	test('renames a model, and removes it with an undo', async ({ page }) => {
		await openApp(page, 'models');
		await row(page, 'Gemma 3 12B').getByRole('button', { name: 'עוד' }).click();
		await page.getByRole('menuitem', { name: 'שינוי השם שמוצג' }).click();
		const name = page.getByRole('dialog').getByRole('textbox', { name: 'השם שמוצג למודל' });
		await expect(name).toHaveValue('Gemma 3 12B');
		await name.fill('Gemma לעבודה');
		await page.getByRole('dialog').getByRole('button', { name: 'שמירה' }).click();
		await expect(toast(page)).toContainText('השם עודכן');
		await expect(row(page, 'Gemma לעבודה')).toHaveCount(1);

		await row(page, 'Gemma לעבודה').getByRole('button', { name: 'עוד' }).click();
		await page.getByRole('menuitem', { name: 'הסרה מהספרייה' }).click();
		await expect(rows(page)).toHaveCount(1);
		await expect(toast(page)).toContainText('הקובץ נשאר בכונן');
		await toast(page).getByRole('button', { name: 'ביטול' }).click();
		await expect(row(page, 'Gemma לעבודה')).toHaveCount(1);
		await expect(toast(page)).toContainText('חזר לספרייה');
	});

	test('a missing file is marked, and comes back when its new place is chosen', async ({ page }) => {
		await openApp(page, 'models');
		const library = await (await page.request.get('/api/library')).json();
		const models = library.models.map((model: { id: string }) => (model.id === 'gemma-3-12b' ? { ...model, missing: true, available: false } : model));
		await pushLive(page, { library: { ...library, models } });
		await expect(row(page, 'Gemma 3 12B')).toContainText('קובץ חסר');
		await expect(row(page, 'Gemma 3 12B')).toContainText('הקובץ לא נמצא בכונן');
		// Choosing nothing changes nothing.
		await row(page, 'Gemma 3 12B').getByRole('button', { name: 'איתור הקובץ' }).click();
		await expect(row(page, 'Gemma 3 12B')).toContainText('קובץ חסר');
		await nextPick(page, 'D:/Moved/gemma-3-12b-it-Q4_K_M.gguf');
		await row(page, 'Gemma 3 12B').getByRole('button', { name: 'איתור הקובץ' }).click();
		await expect(toast(page)).toContainText('Gemma 3 12B שוב זמין');
		await expect(row(page, 'Gemma 3 12B')).toContainText('כבוי');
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
		await expect(toast(page)).toContainText('התיקייה נוספה. נמצא בה מודל אחד.');
		const folders = await (await page.request.get('/api/model-folders')).json();
		expect(folders.folders.map((folder: { path: string }) => folder.path)).toContain('E:/More models');
	});

	test('an empty library says how to start', async ({ page }) => {
		await openApp(page, 'models', { live: { library: { models: [], revision: 2, catalog_revision: 1 } } });
		await expect(page.getByText('עוד אין מודלים בספרייה')).toBeVisible();
		await expect(page.locator('.page-sub')).toHaveText('0 מודלים · 0KB בכונן');
	});
});

test.describe('discover and downloads', () => {
	test('searches Hugging Face, recommends a file and starts its download', async ({ page }) => {
		await openApp(page, 'discover');
		await expect(page.getByRole('tab', { name: 'גילוי והורדה' })).toHaveAttribute('aria-selected', 'true');
		await page.getByRole('textbox', { name: 'חיפוש ב-Hugging Face' }).or(page.getByRole('searchbox', { name: 'חיפוש ב-Hugging Face' })).fill('qwen4');
		const result = page.locator('.result[data-repo="unsloth/Qwen4-35B-A3B-GGUF"]');
		await expect(result.locator('.file-opt')).toHaveCount(3);
		await expect(result).toContainText('412K downloads');
		const recommended = result.locator('.file-opt[aria-pressed="true"]');
		await expect(recommended).toContainText('UD-IQ4_NL · 17.6GB');
		await expect(recommended).toContainText('מומלץ');
		await expect(recommended).toContainText('דרך SSD');
		const small = page.locator('.result[data-repo="Qwen/Qwen4-4B-Instruct-GGUF"] .file-opt[aria-pressed="true"]');
		await expect(small).toContainText('Q4_K_M · 2.6GB');
		await expect(small).toContainText('נכנס בנוחות');

		await result.getByRole('button', { name: /Q3_K_M/ }).click();
		await expect(result.getByRole('button', { name: /Q3_K_M/ })).toHaveAttribute('aria-pressed', 'true');
		await result.getByRole('button', { name: 'הורדה' }).click();
		await expect(toast(page)).toContainText('ההורדה התחילה');
		await expect(page.getByRole('tab', { name: /הורדות/ })).toContainText('1');
		const downloads = await (await page.request.get('/api/downloads')).json();
		expect(downloads.jobs[0].url).toContain('Qwen4-35B-A3B-Q3_K_M.gguf');
	});

	test('downloads from a direct link, and explains a bad one', async ({ page }) => {
		await openApp(page, 'discover');
		const link = page.getByRole('textbox', { name: 'או הורדה מקישור ישיר' });
		await link.fill('https://example.com/model.bin');
		await page.locator('.fld.link').getByRole('button', { name: 'הורדה' }).click();
		await expect(page.locator('.toast.error')).toContainText('Hugging Face');
		await link.fill('https://huggingface.co/Qwen/Qwen4-4B-Instruct-GGUF/resolve/main/Qwen4-4B-Instruct-Q8_0.gguf');
		await link.press('Enter');
		await expect(toast(page)).toContainText('ההורדה התחילה');
	});

	test('when Hugging Face is off, says so and links to the setting', async ({ page }) => {
		await openApp(page, 'models');
		await page.request.post('/api/downloads/settings', { data: { huggingface: false } });
		await page.goto('/next/#/discover');
		await expect(page.getByText('החיפוש ב-Hugging Face כבוי בהגדרות')).toBeVisible();
		await expect(page.getByRole('textbox', { name: 'חיפוש ב-Hugging Face' }).or(page.getByRole('searchbox', { name: 'חיפוש ב-Hugging Face' }))).toBeDisabled();
		await page.getByRole('button', { name: 'הפעלה בהגדרות' }).click();
		await expect(page).toHaveURL(/#\/settings\/storage$/);
		await expect(page.locator('h2')).toHaveText('מודלים ואחסון');
	});

	test('a gated model says how to get access, before and after a download', async ({ page }) => {
		await openApp(page, 'discover');
		await page.getByRole('textbox', { name: 'חיפוש ב-Hugging Face' }).or(page.getByRole('searchbox', { name: 'חיפוש ב-Hugging Face' })).fill('gemma-5');
		const result = page.locator('.result[data-repo="google/gemma-5-1b-it-GGUF"]');
		const callout = result.locator('[data-access="account"]');
		await expect(callout).toContainText('המודל הזה דורש אישור באתר Hugging Face.');
		await expect(callout.getByRole('link', { name: 'פתיחת עמוד המודל' }).or(callout.getByRole('button', { name: 'פתיחת עמוד המודל' }))).toHaveAttribute('href', 'https://huggingface.co/google/gemma-5-1b-it-GGUF');
		await expect(result.getByRole('button', { name: 'הורדה' })).toBeDisabled();
		expect(await axe(page)).toEqual([]);
		await callout.getByRole('button', { name: 'חיבור מפתח' }).click();
		await expect(page).toHaveURL(/#\/settings\/storage$/);

		const now = Math.floor(Date.now() / 1000);
		const url = 'https://huggingface.co/google/gemma-5-1b-it-GGUF/resolve/main/gemma-5-1b-it-Q4_0.gguf';
		const jobs = [{ id: 'g', url, filename: 'gemma-5-1b-it-Q4_0.gguf', quant: 'Q4_0', status: 'failed', downloaded_bytes: 0, total_bytes: 0, verified_bytes: 0, bytes_per_second: 0, verify: '', error: 'This model needs approval on Hugging Face.', error_code: 'access-terms', path: '', created_at: now, completed_at: null }];
		await openApp(page, 'discover/downloads', { live: { downloads: { jobs, directory: 'C:/Models' } } });
		const failed = page.locator('.dl-row[data-job="g"]');
		await expect(failed).toContainText('המפתח לא קיבל גישה למודל הזה. מאשרים את תנאי המודל בעמוד שלו, ומנסים שוב.');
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
		await expect(page.locator('.dl-row[data-job="b"]')).toContainText('הושלם, נבדק ונוסף לספרייה');
		await expect(page.locator('.dl-row[data-job="c"]')).toContainText('הקובץ לא תאם למקור ולכן נמחק');

		await running.getByRole('button', { name: 'השהיה' }).click();
		await expect(running).toHaveAttribute('data-status', 'paused');
		await expect(running).toContainText('מושהה');
		await running.getByRole('button', { name: 'המשך' }).click();
		await expect(running).toHaveAttribute('data-status', 'downloading');
		await page.getByRole('button', { name: 'הסרה מהרשימה של Qwen3.5-2B' }).click();
		await expect(toast(page)).toContainText('המודל נשאר בספרייה');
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
	test('opens from the library with its details, fit and state', async ({ page }) => {
		await openApp(page, 'models', { level: 'advanced', live: loaded() });
		await row(page, 'Qwen3 30B A3B').getByRole('link', { name: 'Qwen3 30B A3B' }).click();
		await expect(page).toHaveURL(/#\/models\/qwen3-30b-a3b$/);
		await expect(page.locator('h1')).toContainText('Qwen3 30B A3B');
		await expect(page.locator('.path-chip')).toContainText('C:/Models/Qwen3-30B-A3B-Q4_K_M.gguf');
		await expect(page.getByText('הקשר וזיכרון')).toBeVisible();
		await expect(page.getByRole('heading', { name: /הזרמת מומחים/ })).toBeVisible();
		await expect(page.getByText('איך המודל ייטען')).toBeVisible();
		// The title bar names the model too.
		await expect(page.locator('.titlebar')).toContainText('Qwen3 30B A3B');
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
			await expect(page.getByText('שכבות בכרטיס המסך (GPU layers)')).toHaveCount(gpu);
			await expect(page.getByText('מעבדים לחישוב (threads)')).toHaveCount(threads);
		});
	}

	test('saves a setting, which comes into effect on the next load', async ({ page }) => {
		await openApp(page, 'models/gemma-3-12b', { level: 'advanced' });
		await expect(page.getByRole('button', { name: 'חזרה לברירות המחדל' })).toBeDisabled();
		await page.getByRole('combobox', { name: 'אורך הקשר' }).selectOption('32768');
		await expect.poll(async () => (await profileOf(page, 'gemma-3-12b')).profile.ctx_size).toBe(32768);
		const saved = await profileOf(page, 'gemma-3-12b');
		expect(saved.profile.context_mode).toBe('manual');
		await expect(page.getByRole('button', { name: 'חזרה לברירות המחדל' })).toBeEnabled();
		// Not loaded: nothing to reload, so no banner.
		await expect(page.locator('.banner')).toHaveCount(0);
		await page.getByRole('button', { name: 'חזרה לברירות המחדל' }).click();
		await expect(toast(page)).toContainText('ההגדרות חזרו לברירות המחדל');
		await expect.poll(async () => (await profileOf(page, 'gemma-3-12b')).is_override).toBe(false);
		await expect(page.getByRole('combobox', { name: 'אורך הקשר' })).toHaveValue('auto');
	});

	test('a change to a loaded model offers to reload now, or to discard it', async ({ page }) => {
		await openApp(page, 'models/gemma-3-12b', { level: 'advanced' });
		await page.getByRole('button', { name: 'טעינה מחדש' }).click();
		await expect(page.locator('.side .live-dot, .side .pill-live').first()).toBeVisible();
		await page.getByRole('combobox', { name: 'עומק חשיבה כברירת מחדל' }).selectOption('high');
		await expect(page.locator('.banner')).toContainText('הם ייכנסו לתוקף בטעינה הבאה');
		await page.getByRole('button', { name: 'ביטול השינויים' }).click();
		await expect(toast(page)).toContainText('השינויים בוטלו');
		await expect(page.locator('.banner')).toHaveCount(0);
		await expect(page.getByRole('combobox', { name: 'עומק חשיבה כברירת מחדל' })).toHaveValue('default');

		await page.getByRole('combobox', { name: 'עומק חשיבה כברירת מחדל' }).selectOption('low');
		await page.getByRole('button', { name: 'לטעון מחדש עכשיו' }).click();
		await expect(toast(page)).toContainText('ההגדרות החדשות פעילות');
		await expect(page.locator('.banner')).toHaveCount(0);
	});

	test('a change from another window is loaded instead of overwritten', async ({ page }) => {
		await openApp(page, 'models/gemma-3-12b', { level: 'advanced' });
		await expect(page.getByRole('combobox', { name: 'עומק חשיבה כברירת מחדל' })).toHaveValue('default');
		const before = await profileOf(page, 'gemma-3-12b');
		await page.request.post('/api/model-profile', { data: { model: 'gemma-3-12b', profile: { reasoning: 'high' }, revision: before.revision } });
		await page.getByRole('combobox', { name: 'אורך הקשר' }).selectOption('16384');
		await expect(toast(page)).toContainText('ההגדרות השתנו בחלון אחר');
		await expect(page.getByRole('combobox', { name: 'עומק חשיבה כברירת מחדל' })).toHaveValue('high');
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

	test('an unknown model says so and leads back to the library', async ({ page }) => {
		await openApp(page, 'models');
		await page.goto('/next/#/models/not-a-model');
		await expect(page.getByText('המודל לא נמצא בספרייה')).toBeVisible();
		await page.getByRole('link', { name: 'חזרה לספרייה' }).click();
		await expect(page).toHaveURL(/#\/models$/);
	});

	test('reload from the command palette loads the model again', async ({ page }) => {
		await openApp(page, 'models', { live: loaded() });
		await page.keyboard.press('Control+k');
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('טעינה מחדש');
		await page.keyboard.press('Enter');
		await expect(toast(page)).toContainText('Qwen3 30B A3B נטען');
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
		await expect(toast(page)).toContainText('התיקייה נוספה. נמצא בה מודל אחד.');
		const added = page.locator('.srow').filter({ hasText: 'D:/More' });
		await expect(added).toHaveCount(1);
		await added.getByRole('button', { name: 'הסרת התיקייה מהרשימה' }).click();
		await expect(toast(page)).toContainText('הקבצים נשארו בכונן');
		await expect(added).toHaveCount(0);
	});

	test('changes the download folder and the download switches', async ({ page }) => {
		await openApp(page, 'settings/storage');
		await nextPick(page, 'D:/Downloads');
		await page.getByRole('button', { name: 'שינוי' }).click();
		await expect(toast(page)).toContainText('הורדות חדשות יישמרו בתיקייה שבחרת.');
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
		await expect(toast(page)).toContainText('החשבון חובר');
		await expect(page.getByText('מחובר בתור test-user')).toBeVisible();
		await page.getByRole('button', { name: 'ניתוק' }).click();
		await expect(toast(page)).toContainText('החשבון נותק');
	});

	test('the chat cache on the drive: limit, clear, and a restart to apply', async ({ page }) => {
		await openApp(page, 'settings/storage');
		await expect(page.locator('.srow').filter({ hasText: 'מקום מקסימלי' })).toContainText('בשימוש 3.2GB מתוך 16GB');
		const max = page.getByRole('textbox', { name: 'מקום מקסימלי בגיגה-בייט' }).or(page.getByRole('spinbutton', { name: 'מקום מקסימלי בגיגה-בייט' }));
		await max.fill('32');
		await max.press('Enter');
		await expect(page.locator('.srow').filter({ hasText: 'מקום מקסימלי' })).toContainText('מתוך 32GB');
		await expect(page.locator('.callout.pending')).toContainText('ייכנס לתוקף כששרת המודלים יופעל מחדש');
		await page.getByRole('button', { name: 'הפעלה מחדש עכשיו' }).click();
		await expect(toast(page)).toContainText('שרת המודלים מופעל מחדש');
		await expect(page.locator('.callout.pending')).toHaveCount(0);
		await page.getByRole('button', { name: 'ניקוי' }).click();
		await expect(toast(page)).toContainText('מטמון השיחות נוקה. פונו 3.2GB.');
		await expect(page.getByRole('button', { name: 'ניקוי' })).toBeDisabled();
	});

	test('turning off Hugging Face is saved for the discover tab', async ({ page }) => {
		await openApp(page, 'settings/storage');
		await page.getByRole('switch', { name: 'חיפוש ופרטים מ-Hugging Face' }).or(page.getByRole('checkbox', { name: 'חיפוש ופרטים מ-Hugging Face' })).click({ force: true });
		await expect.poll(async () => (await (await page.request.get('/api/downloads/settings')).json()).huggingface).toBe(false);
		await page.goto('/next/#/discover');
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
			await page.goto('/next/#/discover');
			await page.getByRole('textbox', { name: 'חיפוש ב-Hugging Face' }).or(page.getByRole('searchbox', { name: 'חיפוש ב-Hugging Face' })).fill('qwen4');
			await expect(page.locator('.file-opt').first()).toBeVisible();
			expect(await axe(page), 'discover').toEqual([]);
			await page.goto('/next/#/discover/downloads');
			await expect(page.locator('.dl-row')).toHaveCount(2);
			expect(await axe(page), 'downloads').toEqual([]);
			await page.goto('/next/#/models/qwen3-30b-a3b');
			await expect(page.getByRole('heading', { name: /הזרמת מומחים/ })).toBeVisible();
			expect(await axe(page), 'model page').toEqual([]);
			await page.goto('/next/#/settings/storage');
			await expect(page.locator('h2')).toHaveText('מודלים ואחסון');
			expect(await axe(page), 'storage').toEqual([]);
		});
	}

	test('the models screens in English run left to right', async ({ page }) => {
		await openApp(page, 'models/qwen3-30b-a3b', { locale: 'en', level: 'developer' });
		await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
		expect(await axe(page), 'model page').toEqual([]);
		await page.goto('/next/#/settings/storage');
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
