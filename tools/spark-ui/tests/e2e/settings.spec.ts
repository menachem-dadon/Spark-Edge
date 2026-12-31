// Wave UI-7: the settings screen (General, Appearance, Voice, Engine and hardware, Privacy and data, Keyboard, About)
// and the first-run wizard, against the stand-in manager (settings-server.mjs), in both themes, with axe.
import { expect, test, type Page } from '@playwright/test';
import { axe, openApp, pushLive, said } from './helpers';

const GB = 1024 ** 3;
const toast = (page: Page, text: string | RegExp) => page.locator('.toast', { hasText: text });
const panel = (page: Page) => page.locator('.spanel-inner');
const application = async (page: Page) => (await page.request.get('/api/application')).json();
const uiValues = async (page: Page) => (await (await page.request.get('/api/ui-preferences')).json()).values;
const settings = async (page: Page, script: Record<string, unknown>) => page.request.post('/api/test/settings', { data: script });
const manager = async (page: Page) => (await page.request.get('/api/test/settings')).json();
const wizard = (page: Page) => page.locator('[data-onboarding]');

test.describe('general', () => {
	test('saves the computer settings in the manager and opens the wizard again', async ({ page }) => {
		await openApp(page, 'settings/general');
		await expect(panel(page).locator('h2')).toHaveText('כללי');
		const startup = page.getByRole('switch', { name: 'להפעיל עם Windows' });
		await expect(startup).not.toBeChecked();
		await startup.check();
		await expect.poll(async () => (await application(page)).launch_at_login).toBe(true);
		await page.getByRole('switch', { name: 'להמשיך לפעול כשהחלון נסגר' }).uncheck();
		await expect.poll(async () => (await application(page)).background_mode).toBe(false);
		await page.getByRole('combobox', { name: 'מודל ברירת מחדל' }).selectOption('gemma-3-12b');
		await expect.poll(async () => (await application(page)).default_model).toBe('gemma-3-12b');
		// The draft model of the library is not offered.
		await expect(page.getByRole('combobox', { name: 'מודל ברירת מחדל' }).locator('option')).toHaveText(['בלי ברירת מחדל', 'Qwen3 30B A3B', 'Gemma 3 12B']);
		await page.getByRole('button', { name: 'מתקדם' }).click();
		await expect(page.getByRole('button', { name: 'מתקדם' })).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(async () => (await uiValues(page)).level).toBe('advanced');
		await page.getByRole('button', { name: 'הצגה שוב' }).click();
		await expect(wizard(page)).toBeVisible();
		await expect(wizard(page)).toHaveAttribute('data-step', '1');
	});

	test('switches the language of the interface', async ({ page }) => {
		await openApp(page, 'settings/general');
		await page.getByRole('combobox', { name: 'שפה' }).selectOption('en');
		await expect(panel(page).locator('h2')).toHaveText('General');
		await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
		await expect.poll(async () => (await application(page)).locale).toBe('en');
		await page.getByRole('combobox', { name: 'Language' }).selectOption('he');
		await expect(panel(page).locator('h2')).toHaveText('כללי');
	});

	test('the backup asks for a folder first, and a cancelled choice saves nothing', async ({ page }) => {
		await openApp(page, 'settings/privacy');
		// Backup without a folder: the folder dialog is cancelled, so nothing is saved. A click and not check(): the
		// switch goes back off at once, and check() would wait for it to stay on.
		await page.getByRole('switch', { name: 'גיבוי אוטומטי' }).click();
		await expect(page.getByRole('switch', { name: 'גיבוי אוטומטי' })).not.toBeChecked();
		expect((await application(page)).backup_enabled).toBe(false);
	});
});

test.describe('appearance', () => {
	test('the reading settings change the chat at once and stay in the manager', async ({ page }) => {
		await openApp(page, 'settings/appearance');
		await page.getByRole('button', { name: 'רחב' }).click();
		await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--read-w'))).toBe('920px');
		await page.getByRole('slider', { name: 'גודל הטקסט בשיחה' }).fill('115');
		await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--chat-scale'))).toBe('1.15');
		await page.getByRole('switch', { name: 'צמצום תנועה' }).check();
		await expect(page.locator('html')).toHaveClass(/reduce-motion/);
		await expect.poll(async () => (await uiValues(page)).appearance).toEqual({ readingWidth: 920, textScale: 115, reduceMotion: true });
		// Back to the defaults: nothing is stored.
		await page.getByRole('button', { name: 'רגיל', exact: true }).click();
		await page.getByRole('slider', { name: 'גודל הטקסט בשיחה' }).fill('100');
		await page.getByRole('switch', { name: 'צמצום תנועה' }).uncheck();
		await expect.poll(async () => (await uiValues(page)).appearance).toBeUndefined();
		await expect(page.locator('html')).not.toHaveClass(/reduce-motion/);
	});

	test('another window gets the change at once', async ({ page }) => {
		await openApp(page, 'chat');
		await pushLive(page, { ui: { revision: 20, values: { theme: 'light', level: 'basic', onboarding: 'done', appearance: { readingWidth: 640, textScale: 90 } } } });
		await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--read-w'))).toBe('640px');
		await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--chat-scale'))).toBe('0.9');
	});

	test('model names: groups by maker, the organization and the full file name (wave UI-8.4)', async ({ page }) => {
		const library = {
			models: [
				{ id: 'qwen3-30b-a3b', display_name: 'Qwen3 30B A3B', path: 'C:/Models/unsloth/Qwen3-30B-A3B-GGUF/Qwen3-30B-A3B-Q4_K_M.gguf', size_bytes: 18.6 * 1024 ** 3, favorite: false, available: true, missing: false, draft_only: false, metadata: {} },
				{ id: 'gemma-3-12b', display_name: 'Gemma 3 12B', path: 'C:/Models/gemma-3-12b-it-Q4_K_M.gguf', size_bytes: 7.3 * 1024 ** 3, favorite: false, available: true, missing: false, draft_only: false, metadata: {} },
				{ id: 'qwen3-4b', display_name: 'Qwen3 4B', path: 'C:/Models/Qwen3-4B-Q8_0.gguf', size_bytes: 4.3 * 1024 ** 3, favorite: false, available: true, missing: false, draft_only: false, metadata: {} }
			],
			revision: 3,
			catalog_revision: 1
		};
		await openApp(page, 'models', { level: 'advanced', live: { library } });
		// One flat list by default.
		await expect(page.locator('#models-panel h3.family')).toHaveCount(0);
		await page.goto('/#/settings/appearance');
		await page.getByRole('checkbox', { name: 'קיבוץ לפי יוצר, למשל Google או Alibaba' }).check();
		await page.getByRole('checkbox', { name: 'שם הארגון, למשל unsloth' }).check();
		await page.getByRole('checkbox', { name: 'השם המלא של הקובץ, במקום שם מקוצר' }).check();
		await expect.poll(async () => (await uiValues(page)).appearance).toEqual({ names: { vendor: true, org: true, fullName: true } });
		await page.goto('/#/models');
		// Every maker has a heading with its logo, and its models come together.
		await expect(page.locator('#models-panel h3.family')).toHaveText([/Google\s*1/, /Alibaba\s*2/]);
		await expect(page.locator('#models-panel h3.family img.vendor-mark')).toHaveCount(2);
		await expect(page.locator('#models-panel .mrow').nth(1)).toHaveAttribute('data-model', 'qwen3-4b');
		await expect(page.locator('#models-panel')).toContainText('Qwen3-30B-A3B-Q4_K_M.gguf');
		await expect(page.locator('#models-panel')).toContainText('unsloth');
	});

	test('custom CSS applies over the design and goes away when deleted', async ({ page }) => {
		await openApp(page, 'settings/appearance', { level: 'developer' });
		const box = page.getByRole('textbox', { name: 'עיצוב מותאם אישית (CSS)' });
		await box.fill('.snav { outline: 3px solid rgb(255, 0, 0); }');
		await box.blur();
		await expect(page.locator('.snav')).toHaveCSS('outline-color', 'rgb(255, 0, 0)');
		await box.fill('');
		await box.blur();
		await expect(page.locator('style[data-custom-css]')).toHaveCount(0);
		await expect.poll(async () => (await uiValues(page)).appearance).toBeUndefined();
	});

	test('has no switch for the conversation list, because its button is remembered', async ({ page }) => {
		await openApp(page, 'settings/appearance', { level: 'developer' });
		await expect(page.getByRole('switch', { name: 'סרגל השיחות תמיד פתוח' })).toHaveCount(0);
	});
});

test.describe('engine and hardware', () => {
	test('shows the hardware and measures the drive', async ({ page }) => {
		await openApp(page, 'settings/engine');
		const card = page.locator('[data-hardware]');
		await expect(card).toContainText('AMD Ryzen 7 7840U · 8 ליבות, AVX2');
		await expect(card).toContainText('NVMe · מהירות הקריאה עוד לא נמדדה');
		await expect(card).toContainText('משולב במעבד · לא בשימוש');
		await expect(card).toContainText('Windows 11 Home · 24H2');
		await card.getByRole('button', { name: 'מדידה מחדש' }).click();
		await expect(card.getByRole('button', { name: 'מודד...' })).toBeDisabled();
		await expect(said(page)).toContainText('המדידה הושלמה: הכונן קורא 2,150MB/s.');
		await expect(card).toContainText('NVMe · קריאה 2,150MB/s (נמדד היום)');
		await card.getByRole('button', { name: 'מדידה מחדש' }).click();
		await expect(toast(page, 'הכונן קורא 1,980MB/s, כמו קודם.')).toBeVisible();
	});

	test('a failed measurement says why', async ({ page }) => {
		await openApp(page, 'settings/engine');
		await settings(page, { measureError: 'The drive did not answer.' });
		await page.locator('[data-hardware]').getByRole('button', { name: 'מדידה מחדש' }).click();
		await expect(toast(page, 'המדידה לא הצליחה:')).toContainText('The drive did not answer.');
	});

	test('checks for engines, downloads one and starts it', async ({ page }) => {
		await openApp(page, 'settings/engine', { level: 'advanced' });
		await expect(panel(page).locator('.srow-title', { hasText: 'CPU · AVX2' })).toBeVisible();
		await expect(page.locator('.spanel-inner .pill-live')).toHaveText('פעיל');
		await page.getByRole('button', { name: 'בדיקת עדכונים' }).click();
		await expect(toast(page, 'המנועים מעודכנים.')).toBeVisible();
		// The newest engine of each kind: Vulkan to download, CUDA does not fit without an NVIDIA card.
		await expect(panel(page).locator('.srow-title').filter({ hasText: /^Vulkan$/ })).toBeVisible();
		await expect(page.getByText('לא מתאים למחשב')).toBeVisible();
		await page.getByRole('button', { name: 'הורדה' }).click();
		await expect(toast(page, 'המנוע Vulkan ירד ונבדק. אפשר להפעיל אותו.')).toBeVisible();
		await page.getByRole('button', { name: 'הפעלה' }).last().click();
		await expect(said(page)).toContainText('המנוע Vulkan c4f1a2b9d פועל.');
		expect((await manager(page)).engines.active).toBe('vulkan-c4f1a2b9d03e');
		await expect(page.getByRole('combobox', { name: 'מנוע ברירת מחדל' })).toHaveValue('vulkan-c4f1a2b9d03e');
		await page.getByRole('combobox', { name: 'מנוע ברירת מחדל' }).selectOption('auto');
		await expect.poll(async () => (await manager(page)).engines.choice).toBe('auto');
	});

	test('an engine that does not start goes back to the one that worked, and busy requests wait', async ({ page }) => {
		await openApp(page, 'settings/engine', { level: 'advanced' });
		await page.getByRole('button', { name: 'בדיקת עדכונים' }).click();
		await page.getByRole('button', { name: 'הורדה' }).click();
		await expect(page.getByRole('button', { name: 'הפעלה' })).toHaveCount(1);
		await settings(page, { rollback: 'vulkan-c4f1a2b9d03e' });
		await page.getByRole('button', { name: 'הפעלה' }).click();
		await expect(toast(page, 'המנוע החדש לא עלה, ולכן Spark Edge חזר למנוע שעבד.')).toContainText('exit code');
		await page.request.post('/api/test/busy', { data: { busy: true } });
		await page.getByRole('button', { name: 'הפעלה' }).click();
		await expect(toast(page, 'יש בקשות שרצות עכשיו.')).toBeVisible();
		await page.request.post('/api/test/busy', { data: { busy: false } });
	});

	test('the developer chooses an engine version', async ({ page }) => {
		await openApp(page, 'settings/engine', { level: 'developer' });
		await page.getByRole('button', { name: 'בדיקת עדכונים' }).click();
		const versions = page.getByRole('combobox', { name: 'גרסת המנוע' });
		await expect(versions.locator('option')).toHaveText(['CPU b6d2ba3c8 (בשימוש)', 'Vulkan c4f1a2b9d (להורדה)', 'Vulkan a01b2c3d4 (להורדה)']);
		await versions.selectOption('vulkan-a01b2c3d4e5f');
		await page.getByRole('button', { name: 'התקנה והפעלה' }).click();
		await expect(said(page)).toContainText('המנוע Vulkan a01b2c3d4 פועל.');
		await expect(versions.locator('option:checked')).toHaveText('Vulkan a01b2c3d4 (בשימוש)');
	});

	test('the performance settings are saved, and the memory for Windows is in GB', async ({ page }) => {
		await openApp(page, 'settings/engine', { level: 'advanced' });
		await page.getByRole('combobox', { name: 'עדיפות במחשב' }).selectOption('high');
		await expect.poll(async () => (await application(page)).process_priority).toBe('high');
		const reserve = page.getByRole('textbox', { name: 'לשמור זיכרון ל-Windows' });
		await expect(reserve).toHaveAttribute('placeholder', /^אוטומטי, עכשיו \d/);
		await reserve.fill('2.5');
		// The window gets the answer of the manager before the next change, as with a person.
		const saved = page.waitForResponse((response) => response.url().endsWith('/api/application') && response.request().method() === 'POST');
		await reserve.press('Enter');
		await saved;
		await expect.poll(async () => (await application(page)).memory_reserve_mib).toBe(2560);
		await reserve.fill('');
		await reserve.press('Enter');
		await expect.poll(async () => (await application(page)).memory_reserve_mib).toBe(0);
	});

	test('basic level hides the engine choice and the performance', async ({ page }) => {
		await openApp(page, 'settings/engine');
		await expect(page.getByText('מנוע ברירת מחדל')).toHaveCount(0);
		await expect(page.getByText('עדיפות במחשב')).toHaveCount(0);
	});
});

test.describe('privacy and data', () => {
	test('turns on the daily backup in a chosen folder', async ({ page }) => {
		await openApp(page, 'settings/privacy');
		await page.request.post('/api/test/browse', { data: { path: 'D:\\Backups' } });
		await page.getByRole('switch', { name: 'גיבוי אוטומטי' }).check();
		await expect.poll(async () => (await application(page)).backup_enabled).toBe(true);
		const app = await application(page);
		expect(app.backup_directory).toBe('D:\\Backups');
		await expect(panel(page)).toContainText('D:\\Backups');
		await expect(panel(page)).toContainText('הגיבוי האחרון: היום');
		await expect(page.getByRole('button', { name: 'הצגה בתיקייה' })).toBeVisible();
	});

	test('logs and updates are saved', async ({ page }) => {
		await openApp(page, 'settings/privacy', { level: 'developer' });
		await page.getByRole('combobox', { name: 'כמה זמן לשמור יומנים' }).selectOption('30');
		await expect.poll(async () => (await application(page)).log_retention_days).toBe(30);
		await page.getByRole('switch', { name: 'לכלול את תוכן ההודעות ביומן' }).check();
		await expect.poll(async () => (await application(page)).log_content).toBe(true);
		await expect(panel(page)).toContainText('זה נכבה מעצמו: ');
		await page.getByRole('combobox', { name: 'כמה מקום היומנים יכולים לתפוס' }).selectOption('50');
		await expect.poll(async () => (await application(page)).log_total_mib).toBe(50);
		await page.getByRole('combobox', { name: 'רמת הפירוט של היומן' }).selectOption({ label: 'מפורט' });
		await expect.poll(async () => (await application(page)).log_level).toBe('debug');
		await page.getByRole('switch', { name: 'בדיקת עדכונים אוטומטית' }).uncheck();
		await expect.poll(async () => (await application(page)).update_check).toBe(false);
	});

	test('exports the settings with or without keys, and imports a file after a preview', async ({ page }) => {
		await openApp(page, 'settings/privacy', { level: 'advanced' });
		const row = panel(page).locator('.srow', { hasText: 'ייצוא וייבוא של ההגדרות' });
		await row.getByRole('button', { name: 'ייצוא', exact: true }).click();
		await expect(toast(page, /ההגדרות נשמרו בקובץ spark-edge-settings-\d{4}-\d{2}-\d{2}\.json\./)).toBeVisible();
		await row.getByRole('checkbox', { name: 'לכלול מפתחות וסיסמאות' }).check();
		await row.getByRole('button', { name: 'ייצוא', exact: true }).click();
		await expect.poll(async () => (await manager(page)).exports).toEqual([{ include_secrets: false }, { include_secrets: true }]);
		await row.getByRole('button', { name: 'ייבוא', exact: true }).click();
		const sheet = page.getByRole('dialog', { name: 'ייבוא הגדרות' });
		await expect(sheet).toContainText('4 הגדרות ישתנו:');
		await expect(sheet.locator('[data-changes] li')).toHaveCount(4);
		await expect(sheet).toContainText('normal יוחלף ב-high');
		await expect(sheet).toContainText('יתווספו 2 מפתחות גישה');
		await expect(sheet).toContainText('הגדרה אחת לא תיובא:');
		expect(await axe(page)).toEqual([]);
		await sheet.getByRole('button', { name: 'החלפת ההגדרות' }).click();
		const done = toast(page, 'ההגדרות יובאו: 4 השתנו, 1 לא יובאו. הפעל מחדש את שרת המודלים, כדי שכל השינויים יחולו.');
		await expect(done).toBeVisible();
		await expect.poll(async () => (await application(page)).process_priority).toBe('high');
		await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
		await done.getByRole('button', { name: 'הפעלה מחדש' }).click();
		await expect(toast(page, 'שרת המודלים מופעל מחדש.')).toBeVisible();
	});

	test('deleting all conversations asks first', async ({ page }) => {
		await openApp(page, 'settings/privacy');
		for (const name of ['ראשונה', 'שנייה']) await page.request.post('/api/conversations', { data: { name, messages: [] } });
		await page.getByRole('button', { name: 'מחיקה', exact: true }).click();
		const dialog = page.getByRole('alertdialog', { name: 'למחוק את כל השיחות?' }).or(page.getByRole('dialog', { name: 'למחוק את כל השיחות?' }));
		await expect(dialog).toContainText('כל 2 השיחות');
		await dialog.getByRole('button', { name: 'מחיקת הכול' }).click();
		await expect(toast(page, 'כל השיחות נמחקו.')).toBeVisible();
		const state = await (await page.request.get('/api/test/chat')).json();
		expect(state.conversations).toEqual([]);
	});

	test('resetting the settings asks first and keeps the computer flags', async ({ page }) => {
		await openApp(page, 'settings/privacy', { theme: 'dark' });
		await page.getByRole('switch', { name: 'בדיקת עדכונים אוטומטית' }).uncheck();
		await expect.poll(async () => (await application(page)).update_check).toBe(false);
		await page.getByRole('button', { name: 'איפוס', exact: true }).click();
		const dialog = page.getByRole('alertdialog', { name: 'לאפס את כל ההגדרות?' }).or(page.getByRole('dialog', { name: 'לאפס את כל ההגדרות?' }));
		await dialog.getByRole('button', { name: 'איפוס' }).click();
		await expect(toast(page, 'ההגדרות אופסו.')).toBeVisible();
		expect((await application(page)).update_check).toBe(true);
		const values = await uiValues(page);
		expect(values.theme).toBeUndefined();
		expect(values.onboarding).toBe('done');
	});
});

test.describe('keyboard, voice and about', () => {
	test('the keyboard topic lists the real shortcuts, and the send keys follow the chat setting', async ({ page }) => {
		await openApp(page, 'settings/keys');
		const rows = panel(page).locator('.krow');
		await expect(rows).toHaveCount(15);
		await expect(rows.filter({ hasText: 'שליחה' }).locator('kbd')).toHaveText(['Enter']);
		await expect(rows.filter({ hasText: 'שאלה מהירה' }).locator('kbd')).toHaveText(['Ctrl', 'Shift', 'Space']);
	});

	test('the chat shortcuts work', async ({ page }) => {
		await openApp(page, 'chat', { level: 'advanced' });
		const inspector = page.locator('.chat');
		const before = await inspector.getAttribute('class');
		await page.keyboard.press('Control+]');
		await expect.poll(() => inspector.getAttribute('class')).not.toBe(before);
		await page.keyboard.press('Control+]');
		await expect.poll(() => inspector.getAttribute('class')).toBe(before);
	});

	test('about shows the versions and checks for an update', async ({ page }) => {
		await openApp(page, 'settings/about');
		await expect(page.locator('[data-version]')).toHaveText('0.9.0');
		await expect(panel(page)).toContainText('b6d2ba3c8 · AVX2');
		await page.getByRole('button', { name: 'בדיקת עדכונים' }).click();
		await expect(toast(page, 'יש גרסה חדשה: 0.10.0.')).toBeVisible();
		await expect(panel(page)).toContainText('גרסה 0.10.0 זמינה. אצלך מותקנת 0.9.0.');
		await expect(page.getByRole('link', { name: 'לדף ההורדה' }).or(page.getByRole('button', { name: 'לדף ההורדה' }))).toBeVisible();
	});

	test('the licenses show inside the app, with the folder when it is there', async ({ page }) => {
		await openApp(page, 'settings/about');
		await page.getByRole('button', { name: 'רישיונות' }).click();
		const sheet = page.getByRole('dialog', { name: 'הרישיונות של מה שבתוך Spark Edge' });
		const list = sheet.locator('[data-licenses]');
		await expect(list).toContainText('Tabler Icons');
		await expect(list).toContainText('llama.cpp (ggml)');
		await expect(list).toContainText('katex');
		await sheet.locator('summary', { hasText: 'Tabler Icons' }).click();
		await expect(sheet.locator('details[open] pre')).toContainText('Copyright (c) 2020-2026');
		await expect(sheet.getByRole('button', { name: 'פתיחת תיקיית הרישיונות' })).toBeVisible();
		expect(await axe(page)).toEqual([]);
	});

	test('a failed update check says why', async ({ page }) => {
		await openApp(page, 'settings/about');
		await settings(page, { updateError: 'GitHub did not answer.' });
		await page.getByRole('button', { name: 'בדיקת עדכונים' }).click();
		await expect(toast(page, 'לא הצלחנו לבדוק עדכונים:')).toContainText('GitHub did not answer.');
	});

	test('the settings of long conversations are saved, each at its level', async ({ page }) => {
		await openApp(page, 'settings/chat', { level: 'developer' });
		const saved = async () => ((await (await page.request.get('/api/ui-preferences')).json()) as { values: { chat?: Record<string, unknown> } }).values.chat;
		const when = page.getByRole('textbox', { name: 'מתי לדחוס' });
		await expect(when).toHaveValue('80');
		await when.fill('70');
		await when.press('Enter');
		await expect.poll(async () => (await saved())?.compactPercent).toBe(70);
		// A value outside the range goes back to the saved one.
		await when.fill('5');
		await when.press('Enter');
		await expect(when).toHaveValue('70');
		const prompt = page.getByRole('textbox', { name: 'ההנחיה לסיכום' });
		await prompt.fill('Only names.');
		await prompt.blur();
		await expect.poll(async () => (await saved())?.compactPrompt).toBe('Only names.');
		await page.getByRole('switch', { name: 'דחיסה אוטומטית' }).click();
		await expect(when).toBeDisabled();
		await expect.poll(async () => (await saved())?.autoCompact).toBe(false);
		await page.request.post('/api/ui-preferences', { data: { values: { level: 'basic' } } });
		await expect(page.getByRole('switch', { name: 'דחיסה אוטומטית' })).toBeVisible();
		await expect(when).toHaveCount(0);
	});
});

test.describe('activity', () => {
	test('the drive metric compares with the measured speed', async ({ page }) => {
		await openApp(page, 'activity', { level: 'advanced' });
		const about = page.locator('[data-metric="drive"] .ask');
		await expect(about).toHaveAttribute('data-tip', /מדוד אותו בהגדרות, במנוע וחומרה/);
		await page.request.post('/api/hardware/measure');
		await page.reload();
		await expect(about).toHaveAttribute('data-tip', /0% ממה שהכונן מסוגל לקרוא \(2,150MB\/s, נמדד היום\)/);
	});
});

test.describe('first-run wizard', () => {
	const empty = { library: { models: [], revision: 2, catalog_revision: 1 } };

	test('opens by itself on an empty library, scans, recommends and downloads', async ({ page }) => {
		await openApp(page, 'chat', { onboarding: 'new', live: empty });
		await expect(wizard(page)).toBeVisible();
		await expect(wizard(page)).toContainText('ברוך הבא ל-Spark Edge');
		expect(await axe(page)).toEqual([]);
		await page.getByRole('button', { name: 'בוא נתחיל' }).click();
		await expect(wizard(page)).toHaveAttribute('data-step', '2');
		const list = page.locator('[data-hw] li');
		await expect(list.nth(0)).toContainText('8 ליבות, תומך ב-AVX2');
		await expect(list.nth(1)).toContainText('מספיק למודל בינוני');
		await expect(list.nth(2)).toContainText('כונן: NVMe · 2,150MB/s');
		await expect(list.nth(2)).toContainText('מצוין');
		await expect(list.nth(3)).toContainText('לא יעזור כאן');
		await page.getByRole('button', { name: 'הבא', exact: true }).click();
		await expect(wizard(page)).toHaveAttribute('data-step', '3');
		await expect(page.locator('[data-pick]')).toHaveCount(4);
		// 16GB: two recommendations, one for expert streaming and one for a regular run.
		await expect(page.locator('.rec')).toHaveText(['מומלץ להרצה רגילה', 'מומלץ להזרמת מומחים']);
		await expect(page.locator('[data-pick="qwen4"]')).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('[data-pick="qwen4"]')).toContainText('רק 8 מתוך 256 המומחים שלו');
		await expect(page.locator('[data-pick="qwen4"]')).toContainText('כ-3 טוקנים לשנייה');
		await expect(page.locator('[data-pick="qwen4"] .fit-label')).toHaveText('דרך SSD');
		await expect(page.locator('[data-pick="gemma4"]')).toContainText('Gemma 4 E4B');
		// the size counts the part that reads images
		await expect(page.locator('[data-pick="gemma4"]')).toContainText('5.6GB · כ-5 טוקנים לשנייה. רואה תמונות');
		await expect(page.locator('[data-pick="lfm3"]')).toContainText(/1GB · כ-13 טוקנים לשנייה\. לשאלות קצרות/);
		await expect(page.locator('[data-no-space]')).toHaveCount(0);
		expect(await axe(page)).toEqual([]);
		await page.locator('[data-pick="gemma4"]').click();
		await expect(page.locator('[data-pick="gemma4"]')).toHaveAttribute('aria-pressed', 'true');
		await page.getByRole('button', { name: 'הורדה', exact: true }).click();
		await expect(wizard(page)).toHaveAttribute('data-step', '4');
		await expect(wizard(page)).toContainText('מורידים את Gemma 4 E4B');
		const downloads = await (await page.request.get('/api/downloads')).json();
		const job = downloads.jobs.at(-1);
		expect(job.url).toMatch(/google\/gemma-4-E4B-it-qat-q4_0-gguf\/.*\/gemma-4-E4B_q4_0-it\.gguf$/);
		// the part that reads images always downloads with the model
		expect(job.extra_urls).toEqual([expect.stringMatching(/\/gemma-4-E4B-it-mmproj\.gguf$/)]);
		await pushLive(page, { downloads: { ...downloads, jobs: downloads.jobs.map((item: { id: string; total_bytes?: number }) => (item.id === job.id ? { ...item, status: 'completed', downloaded_bytes: item.total_bytes ?? 1, bytes_per_second: 0 } : item)) } });
		await expect(wizard(page)).toHaveAttribute('data-step', '5');
		await expect(wizard(page)).toContainText('Gemma 4 E4B ירד, נבדק ונוסף לספרייה.');
		await page.getByRole('button', { name: 'לשיחה הראשונה' }).click();
		await expect(wizard(page)).toBeHidden();
		await expect.poll(async () => (await uiValues(page)).onboarding).toBe('done');
		await page.reload();
		await expect(page.locator('h1:visible')).toBeVisible();
		await expect(wizard(page)).toBeHidden();
	});

	test('recommends by the memory and by the room on the drive', async ({ page }) => {
		const drive = { root: 'C:\\', kind: 'nvme', bus: 'NVMe', model: 'SSD', total_bytes: 500 * GB, free_bytes: 14.5 * GB, folder: 'C:/Models', speed: { bytes_per_second: 1580e6, measured_ms: Date.now(), source: 'model', bytes: 1, elapsed_ms: 1 } };
		const cases = [
			{ gb: 31.7, badges: { qwen4: 'מומלץ למחשב שלך' }, chosen: 'gemma4' },
			{ gb: 15.7, badges: { gemma4: 'מומלץ להרצה רגילה', qwen4: 'מומלץ להזרמת מומחים' }, chosen: 'gemma4' },
			{ gb: 7.8, badges: { qwen35: 'מומלץ למחשב שלך' }, chosen: 'qwen35' },
			{ gb: 5.8, badges: { gemma4: 'מומלץ למחשב שלך' }, chosen: 'gemma4' },
			{ gb: 3.9, badges: { lfm3: 'מומלץ למחשב שלך' }, chosen: 'lfm3' }
		];
		await openApp(page, 'chat', { onboarding: 'new', live: empty });
		for (const { gb, badges, chosen } of cases) {
			await page.request.post('/api/test/settings', { data: { hardware: { memory: { total_mib: Math.round(gb * 1024), available_mib: 1024 }, drive } } });
			await page.reload();
			await page.getByRole('button', { name: 'בוא נתחיל' }).click();
			await page.getByRole('button', { name: 'הבא', exact: true }).click();
			await expect(page.locator('.rec')).toHaveCount(Object.keys(badges).length);
			for (const [id, text] of Object.entries(badges)) await expect(page.locator(`[data-pick="${id}"] .rec`)).toHaveText(text);
			await expect(page.locator(`[data-pick="${chosen}"]`)).toHaveAttribute('aria-pressed', 'true');
			await expect(page.locator('[data-pick="gemma4"] .pn')).toHaveText(gb < 6.5 ? 'Gemma 4 E2B' : 'Gemma 4 E4B');
			await expect(page.locator('[data-pick="qwen4"] [data-no-space]')).toHaveText('אין מספיק מקום בכונן. פנויים 14.5GB');
			await expect(page.locator('[data-no-space]')).toHaveCount(1);
		}
	});

	test('skipping it keeps it closed, and it does not open when models exist', async ({ page }) => {
		await openApp(page, 'chat', { onboarding: 'new', live: empty });
		await page.getByRole('button', { name: 'דילוג על האשף' }).click();
		await expect(wizard(page)).toBeHidden();
		await expect.poll(async () => (await uiValues(page)).onboarding).toBe('skipped');
		await openApp(page, 'chat', { onboarding: 'new' });
		await page.waitForTimeout(500);
		await expect(wizard(page)).toBeHidden();
	});

	test('a folder of models ends the wizard at once', async ({ page }) => {
		await openApp(page, 'chat', { onboarding: 'new', live: empty });
		await page.getByRole('button', { name: 'בוא נתחיל' }).click();
		await page.getByRole('button', { name: 'הבא', exact: true }).click();
		await page.request.post('/api/test/browse', { data: { path: 'E:/Models' } });
		await page.getByRole('button', { name: 'יש לי כבר מודלים: הוספת תיקייה' }).click();
		await expect(wizard(page)).toHaveAttribute('data-step', '5');
		await expect(wizard(page)).toContainText('מודל אחד נוסף לספרייה.');
	});

	test('the command palette opens it', async ({ page }) => {
		await openApp(page, 'chat');
		await page.keyboard.press('Control+k');
		await page.getByRole('combobox', { name: 'חיפוש ופקודות' }).fill('אשף');
		await page.keyboard.press('Enter');
		await expect(wizard(page)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(wizard(page)).toBeHidden();
	});
});

for (const theme of ['light', 'dark'] as const) {
	test(`every settings topic passes axe, ${theme} theme`, async ({ page }) => {
		test.setTimeout(120_000);
		await openApp(page, 'settings/general', { theme, level: 'developer' });
		const problems: string[] = [];
		for (const topic of ['general', 'appearance', 'chat', 'voice', 'storage', 'engine', 'privacy', 'keys', 'about']) {
			await page.goto(`/#/settings/${topic}`);
			await expect(page.locator(`[data-panel="${topic}"]`)).toBeVisible();
			await page.waitForTimeout(150);
			problems.push(...(await axe(page)).map((item) => `${topic}: ${item}`));
		}
		expect(problems).toEqual([]);
	});

	test(`the wizard passes axe, ${theme} theme`, async ({ page }) => {
		await openApp(page, 'chat', { theme, onboarding: 'new', live: { library: { models: [], revision: 2, catalog_revision: 1 } } });
		await expect(wizard(page)).toBeVisible();
		await page.getByRole('button', { name: 'בוא נתחיל' }).click();
		await expect(page.locator('[data-hw] li.done')).toHaveCount(4);
		expect(await axe(page)).toEqual([]);
	});
}
