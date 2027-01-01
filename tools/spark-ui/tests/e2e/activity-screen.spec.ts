// Wave UI-6: the Activity screen (the engine board, the requests and the logs), against agents-server.mjs.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { activity, callsTo, fits, library, loadedModels, metrics, narrow, open, requests } from './agents-helpers';
import { axe, pushLive, said } from './helpers';

const metric = (page: Page, id: string) => page.locator(`[data-metric="${id}"]`);
const request = (page: Page, id: number) => page.locator(`tr[data-request="${id}"]`);

test.describe('the engine board', () => {
	test('says in words and numbers what the engine does now', async ({ page }) => {
		await open(page, 'activity');
		await expect(page.locator('.pill-live')).toHaveText('כותב עכשיו · Claude Code');
		await expect(metric(page, 'write')).toContainText('3.1');
		await expect(metric(page, 'hits').locator('.v')).toHaveText('58%');
		await expect(metric(page, 'drive')).toContainText('182');
		await expect(metric(page, 'memory')).toContainText('11.2 מתוך 16GB');
		await expect(metric(page, 'saved').locator('.v')).toHaveText('93%');
		const hive = page.locator('[data-card="hive"]');
		await expect(hive.locator('svg polygon')).toHaveCount(128);
		await expect(hive).toContainText('השכבה שרצה עכשיו: 12');
		await expect(hive).toContainText('74 מומחים בזיכרון, 4 שנקראו עכשיו מהכונן, 50 רק בכונן');
		await expect(hive.locator('.why')).toHaveAttribute('data-limit', 'drive');
		await expect(hive.locator('.why')).toContainText('כ-54% מהזמן הוא המתנה לכונן');
		// The raw counters are for developers.
		await expect(page.locator('[data-table="counters"]')).toHaveCount(0);
		expect(await axe(page)).toEqual([]);
		await hive.getByRole('button', { name: 'להגדרות המודל' }).click();
		await expect(page).toHaveURL(/#\/models\/.*qwen4-35b/);
	});

	test('a chart is read with the keyboard and as a table', async ({ page }) => {
		await open(page, 'activity');
		const chart = page.locator('#chart-drive');
		await chart.focus();
		await page.keyboard.press('End');
		await expect(page.locator('.chart-tip').first()).toContainText('MB');
		await page.keyboard.press('Home');
		await expect(page.locator('.chart-tip').first()).toContainText('4:55');
		expect(await axe(page)).toEqual([]);
		const card = page.locator('.chart-card').first();
		const before = await card.boundingBox();
		await page.getByRole('button', { name: 'הצגה כטבלה' }).first().click();
		await expect(card.locator('.chart-wrap')).toHaveCount(0);
		expect(await card.boundingBox()).toEqual(before);
		await expect(page.locator('#chart-write-table tbody tr')).toHaveCount(60);
		await expect(page.locator('#chart-write-table')).toContainText('לא כתב');
		expect(await axe(page)).toEqual([]);
		await page.getByRole('button', { name: 'הצגה כגרף' }).click();
		await expect(page.locator('#chart-write-table')).toHaveCount(0);
		await expect(card.locator('.chart-wrap')).toBeVisible();
	});

	test('shows one model, and says in one sentence that the experts do not apply to a dense model (8.3.14)', async ({ page }) => {
		await open(page, 'activity');
		await page.locator('#activity-model').selectOption({ label: 'Qwen3.5-2B (מודל עזר)' });
		await expect(metric(page, 'write')).toContainText('27.4');
		await expect(metric(page, 'hits')).toContainText('המודל הזה צפוף (dense) ולא בנוי ממומחים (MoE), ולכן המדד הזה לא חל עליו.');
		const hive = page.locator('[data-card="hive"]');
		await expect(hive).toContainText('המודל הזה צפוף (dense) ולא בנוי ממומחים (MoE), ולכן אין לו חלת מומחים.');
		await expect(hive.locator('svg polygon')).toHaveCount(0);
		await expect(hive.locator('.why')).toHaveCount(0);
		expect(await axe(page)).toEqual([]);
	});

	test('the numbers move with the live channel, and a reset starts over', async ({ page }) => {
		await open(page, 'activity');
		const faster = structuredClone(metrics);
		faster.models['qwen4-35b'].tokens_per_second = 4.6;
		await pushLive(page, { metrics: faster });
		await expect(metric(page, 'write')).toContainText('4.6');
		await page.getByRole('button', { name: 'איפוס מונים' }).click();
		await expect(said(page)).toContainText('המונים אופסו. המדידה מתחילה מעכשיו.');
		expect(await callsTo(page, '/api/activity/reset')).toHaveLength(1);
		await expect(page.locator('[data-card="hive"] .why')).toHaveAttribute('data-limit', 'none');
		await expect(page.locator('.chart-card').first()).toContainText('עוד אין מדידות ב-5 הדקות האחרונות.');
	});

	test('developers see the raw counters and the settings that run', async ({ page }) => {
		await open(page, 'activity', { level: 'developer', theme: 'dark' });
		const table = page.locator('[data-table="counters"]');
		await expect(table.locator('[data-counter="cache_hits"]')).toContainText('412,906');
		await expect(table.locator('[data-counter="bytes_read"]')).toContainText('61.4GB');
		expect(await axe(page)).toEqual([]);
	});

	test('nothing loaded is told', async ({ page }) => {
		const none = { ...loadedModels, data: loadedModels.data.map((model) => ({ ...model, status: { value: 'unloaded' } })) };
		await open(page, 'activity', { live: { library, models: none, metrics: { ...metrics, models: {} } }, manager: { active: [], requests: [], activity: { models: {} } } });
		await expect(page.locator('#activity-panel')).toContainText('אין מודל טעון.');
		await expect(page.locator('.tabs-row')).toContainText('אין בקשות עכשיו');
		await expect(metric(page, 'write')).toContainText('עוד לא נמדד');
		expect(await axe(page)).toEqual([]);
	});

	test('the diagnostics bundle is a file', async ({ page }) => {
		await open(page, 'activity');
		const download = page.waitForEvent('download');
		await page.getByRole('button', { name: 'חבילת אבחון' }).click();
		const file = await download;
		expect(file.suggestedFilename()).toMatch(/^spark-edge-diagnostics-.*\.zip$/);
		// Edge stops when its page closes in the middle of a download.
		expect(readFileSync(await file.path()).subarray(0, 2).toString()).toBe('PK');
	});
});

test.describe('the requests', () => {
	test('each one opens to its time line', async ({ page }) => {
		await open(page, 'activity/requests');
		await expect(page.locator('tr[data-request]')).toHaveCount(5);
		await expect(request(page, 9)).toContainText('כותב');
		await expect(request(page, 7)).toContainText('מודל עזר · כותרת לשיחה');
		await expect(request(page, 5)).toContainText('curl · מהרשת');
		const button = request(page, 9).getByRole('button');
		await button.click();
		await expect(button).toHaveAttribute('aria-expanded', 'true');
		const detail = page.locator('#request-9');
		await expect(detail).toContainText('קריאת ההודעה: 6.2 שנ׳');
		await expect(detail).toContainText('נלקח מהמטמון: 17,050 טוקנים (93%)');
		await expect(detail).toContainText('קריאות כלים: 2');
		await expect(detail).toContainText('פרוטוקול: Anthropic Messages');
		expect(await axe(page)).toEqual([]);
		// The reason of an error is in plain words, not a code.
		await request(page, 6).getByRole('button').click();
		await expect(page.locator('#request-6')).toContainText('הסיבה:');
		await expect(page.locator('#request-6')).not.toContainText('SE-CTX');
		await expect(detail).toHaveCount(0);
	});

	test('the preparation of the cache stands in the details of its answer', async ({ page }) => {
		const answer = requests().requests[0]!;
		const ahead = { ...answer, id: 20, started_ms: answer.started_ms + answer.duration_ms + 40, source: { kind: 'prepare', id: '', name: '', network: false }, duration_ms: 1400, input_tokens: 1452, cached_tokens: 1284, output_tokens: 1 };
		await open(page, 'activity/requests', { manager: { active: [], requests: [ahead, answer] } });
		await expect(page.locator('tr[data-request]')).toHaveCount(1);
		await request(page, 8).getByRole('button').click();
		await expect(page.locator('#request-8 [data-prepared]')).toHaveText('המטמון הוכן להודעה הבאה: 1.4 שנ׳, 168 טוקנים חדשים נקראו');
		// Without its answer it has a row and a name of its own.
		await open(page, 'activity/requests', { manager: { active: [], requests: [ahead] } });
		await expect(request(page, 20)).toContainText('הכנת המטמון');
	});

	test('are filtered by who asked, by errors and by text', async ({ page }) => {
		await open(page, 'activity/requests');
		const rows = page.locator('tr[data-request]');
		await page.getByRole('button', { name: 'סוכנים', exact: true }).click();
		await expect(rows).toHaveCount(3);
		await page.getByRole('button', { name: 'שגיאות', exact: true }).click();
		await expect(rows).toHaveCount(1);
		await page.getByRole('button', { name: 'הכול', exact: true }).click();
		await page.getByRole('searchbox', { name: 'חיפוש בבקשות' }).or(page.getByRole('textbox', { name: 'חיפוש בבקשות' })).fill('qwen3.5');
		await expect(rows).toHaveCount(1);
		await page.getByRole('searchbox', { name: 'חיפוש בבקשות' }).or(page.getByRole('textbox', { name: 'חיפוש בבקשות' })).fill('zzz');
		await expect(page.locator('#activity-panel')).toContainText('אין בקשות שמתאימות לסינון.');
	});

	test('a request that ends moves from running to done', async ({ page }) => {
		await open(page, 'activity/requests');
		const running = requests().active[0];
		await page.request.post('/api/test/agents', { data: { active: [], requests: [{ ...running, state: 'done', duration_ms: 80_000 }, ...requests().requests] } });
		await expect(request(page, 9)).toContainText('הושלם');
		await expect(request(page, 9)).toContainText('1:20');
		await expect(page.locator('tr[data-request]')).toHaveCount(5);
		await expect(page.locator('.tabs-row')).toContainText('אין בקשות עכשיו');
	});

	test('an empty list explains itself', async ({ page }) => {
		await open(page, 'activity/requests', { manager: { active: [], requests: [], activity } });
		await expect(page.locator('#activity-panel')).toContainText('עוד אין בקשות');
	});
});

// The whole text of the engine, the second view of the logs.
const fullText = (page: Page) => page.getByRole('button', { name: 'הטקסט המלא' }).click();

test.describe('the events of the log', () => {
	const list = (page: Page) => page.getByRole('log', { name: 'אירועים ביומן' });

	test('say in words what happened, mark the errors, and grow while they are open', async ({ page }) => {
		await open(page, 'activity/logs');
		await expect(list(page).locator('[data-event]')).toHaveCount(5);
		const crash = list(page).locator('[data-event="engine.crashed"]');
		await expect(crash).toHaveClass(/error/);
		await expect(crash).toContainText('שגיאה');
		await expect(crash).toContainText('שרת המודלים קרס');
		await expect(crash).toContainText('exit_code: 5');
		await expect(list(page).locator('[data-event="request.completed"]')).toContainText('Qwen4-35B-A3B');
		expect(await axe(page)).toEqual([]);
		await page.request.post('/api/test/agents', { data: { event: { lvl: 'warn', cmp: 'model', evt: 'model.load_failed', msg: 'no memory' } } });
		await expect(list(page).locator('[data-event]')).toHaveCount(6);
		await expect(list(page).locator('[data-event]').first()).toContainText('טעינת המודל נכשלה');
	});

	test('are filtered by severity, part, model and text', async ({ page }) => {
		await open(page, 'activity/logs');
		const rows = list(page).locator('[data-event]');
		await page.getByText('אזהרות', { exact: true }).click();
		await expect(rows).toHaveCount(2);
		await page.getByText('הכול', { exact: true }).click();
		await page.getByRole('combobox', { name: 'סינון לפי רכיב' }).selectOption({ label: 'הגדרות' });
		await expect(rows).toHaveCount(1);
		await page.getByRole('combobox', { name: 'סינון לפי רכיב' }).selectOption({ label: 'כל הרכיבים' });
		await page.getByRole('combobox', { name: 'סינון לפי מודל' }).selectOption({ label: 'Qwen4-35B-A3B' });
		await expect(rows).toHaveCount(2);
		await page.getByRole('combobox', { name: 'סינון לפי מודל' }).selectOption({ label: 'כל המודלים' });
		const search = page.getByRole('searchbox', { name: 'חיפוש באירועים' }).or(page.getByRole('textbox', { name: 'חיפוש באירועים' }));
		await search.fill('ICON');
		await expect(rows).toHaveCount(1);
		await search.fill('nothing like this');
		await expect(list(page)).toContainText('אין אירועים שמתאימים לסינון.');
	});

	test('a request leads to its own events, and back to all of them', async ({ page }) => {
		await open(page, 'activity/requests');
		await request(page, 6).getByRole('button').click();
		const detail = page.locator('#request-6');
		await expect(detail).toContainText('req_00000000000000a6');
		await detail.getByRole('button', { name: 'לאירועים שלה ביומן' }).click();
		await expect(page).toHaveURL(/#\/activity\/logs$/);
		await expect(list(page).locator('[data-event]')).toHaveCount(1);
		await expect(list(page).locator('[data-event]')).toContainText('בקשה נכשלה');
		await expect(page.locator('[data-request-filter]')).toContainText('req_00000000000000a6');
		expect(await axe(page)).toEqual([]);
		// The arrow goes back to the same request, still open.
		await page.getByRole('link', { name: 'חזרה לבקשה' }).click();
		await expect(page).toHaveURL(/#\/activity\/requests$/);
		await expect(detail).toContainText('req_00000000000000a6');
		await detail.getByRole('button', { name: 'לאירועים שלה ביומן' }).click();
		await expect(page.locator('[data-request-filter]')).toBeVisible();
		await page.keyboard.press('Alt+ArrowRight');
		await expect(detail).toContainText('req_00000000000000a6');
		await detail.getByRole('button', { name: 'לאירועים שלה ביומן' }).click();
		await page.getByRole('button', { name: 'להציג את כולם' }).click();
		await expect(list(page).locator('[data-event]')).toHaveCount(5);
		// A request chosen in the log itself: the arrow goes back to all the events.
		for (const back of [() => page.getByRole('button', { name: 'חזרה לכל האירועים' }).click(), () => page.keyboard.press('Alt+ArrowRight')]) {
			await list(page).getByRole('button', { name: 'req_00000000000000a8' }).click();
			await expect(list(page).locator('[data-event]')).toHaveCount(1);
			await back();
			await expect(page.locator('[data-request-filter]')).toHaveCount(0);
			await expect(list(page).locator('[data-event]')).toHaveCount(5);
		}
	});
});

test.describe('the text of the log', () => {
	test('are read line by line, filtered, and grow while they are open', async ({ page }) => {
		await open(page, 'activity/logs');
		await fullText(page);
		const view = page.getByRole('log', { name: 'יומן המנוע' });
		await expect(view.locator('.ll')).toHaveCount(5);
		await expect(view.locator('.ll.err')).toContainText('21:45:38');
		await expect(view.locator('.ll.err')).toContainText('failed to open the draft model');
		expect(await axe(page)).toEqual([]);
		await page.request.post('/api/test/agents', { data: { log: '0.06.000.000 W srv  one more line\n' } });
		await expect(view.locator('.ll')).toHaveCount(6);
		await page.getByText('אזהרות', { exact: true }).click();
		await expect(view.locator('.ll')).toHaveCount(3);
		await page.getByText('הכול', { exact: true }).click();
		await page.getByRole('searchbox', { name: 'חיפוש ביומן' }).or(page.getByRole('textbox', { name: 'חיפוש ביומן' })).fill('icon');
		await expect(view.locator('.ll')).toHaveCount(1);
	});

	test('an older session, the download and the folder', async ({ page }) => {
		await open(page, 'activity/logs');
		await fullText(page);
		const view = page.getByRole('log', { name: 'יומן המנוע' });
		await expect(view.locator('.ll')).toHaveCount(5);
		const download = page.waitForEvent('download');
		await page.getByRole('button', { name: 'הורדה', exact: true }).click();
		const file = await download;
		expect(file.suggestedFilename()).toMatch(/^session-\d{8}-214534\.log$/);
		expect(readFileSync(await file.path(), 'utf8')).toContain('session started');
		const revealed = page.waitForRequest((item) => item.url().endsWith('/api/reveal'));
		await page.getByRole('button', { name: 'פתיחת התיקייה' }).click();
		expect((await revealed).postDataJSON()).toEqual({ path: 'C:/Data/logs' });
		await page.getByRole('combobox', { name: 'הפעלה' }).selectOption({ label: 'אתמול 09:12' });
		await expect(view.locator('.ll')).toHaveCount(1);
		await expect(view.locator('.lt')).toHaveText('09:12:00');
	});
});

test('the screen works in English and in a narrow window', async ({ page }) => {
	await page.setViewportSize(narrow);
	await open(page, 'activity', { locale: 'en', theme: 'dark' });
	await expect(page.locator('.pill-live')).toHaveText('Writing now · Claude Code');
	expect(await fits(page)).toBe(true);
	expect(await axe(page)).toEqual([]);
	for (const tab of ['requests', 'logs']) {
		await page.locator(`#activity-tab-${tab}`).click();
		await expect(page).toHaveURL(new RegExp(`#/activity/${tab}$`));
		await expect(page.locator('#activity-panel')).toHaveAttribute('aria-labelledby', `activity-tab-${tab}`);
		expect(await fits(page)).toBe(true);
		expect(await axe(page)).toEqual([]);
	}
});
