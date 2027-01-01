// Wave UI-19: short words, a "?" that floats, a way back for every setting, and a quiet strip. Above all: nothing on the screen moves.
import { expect, test, type Page } from '@playwright/test';
import { levelAtLeast } from '../../src/lib/state/preferences.svelte';
import { axe, go, moreSettings, openApp, pushLive, type Level } from './helpers';
import { lineKey, panels, pattern, words } from './ui19-words';
import { ask, expectStill, helpTip, leave, moved, remember, shifts, watchShifts } from './still';

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const QWEN = 'qwen3-30b-a3b';
const GEMMA = 'gemma-3-12b';
const locales = ['he', 'en'] as const;
const levels: Level[] = ['basic', 'advanced', 'developer'];

const row = (page: Page, title: string) => page.locator('.srow').filter({ has: page.locator('.srow-title > span:first-child, .srow-title > bdi').filter({ hasText: new RegExp(`^${title}$`) }) });

// What the engine does now: the state of one model, and its numbers while it writes.
function engine(id: string, status: Record<string, unknown>, writes?: { speed: number; drive?: number; rests?: boolean }) {
	const other = id === QWEN ? GEMMA : QWEN;
	return {
		models: { data: [{ id, status }, { id: other, status: { value: 'unloaded' } }], stale: false },
		metrics: {
			models:
				status.value === 'loaded'
					? {
							[id]: {
								generating: Boolean(writes && !writes.rests),
								tokens_per_second: writes?.speed ?? 0,
								prompt_tokens_per_second: 40,
								drive_bytes_per_second: writes?.drive ?? 0,
								engine: true,
								paging: id === QWEN ? { enabled: true, process_rss_bytes: 8.2 * GB, cache_hit_rate: 0.8, cache_committed_bytes: 6 * GB, cache_limit_bytes: 6 * GB, resident_experts: 900, bytes_read: 1 } : { enabled: false, process_rss_bytes: 7.1 * GB }
							}
						}
					: {},
			memory: { total_bytes: 16 * GB, available_bytes: (status.value === 'loaded' ? 4.8 : 9.6) * GB }
		}
	};
}

const strip = (page: Page) => page.locator('.engine-strip');
const slot = (page: Page, name: string) => strip(page).locator(`[data-strip="${name}"]`);

test.describe('the "?" floats, and nothing on the screen moves', () => {
	const places: { route: string; level: Level }[] = [
		{ route: 'settings/general', level: 'basic' },
		{ route: 'settings/chat', level: 'developer' },
		{ route: 'settings/privacy', level: 'advanced' },
		{ route: `models/${QWEN}`, level: 'developer' },
		{ route: 'chat', level: 'advanced' },
		{ route: 'chat/prompts', level: 'basic' },
		{ route: 'agents', level: 'basic' },
		{ route: 'tools/servers', level: 'advanced' },
		{ route: 'tools/builtin', level: 'advanced' },
		{ route: 'server', level: 'advanced' },
		{ route: 'activity', level: 'advanced' }
	];

	for (const locale of locales) {
		for (const { route, level } of places) {
			test(`${route}, ${level}, ${locale}`, async ({ page }) => {
				await openApp(page, route, { level, locale, theme: locale === 'he' ? 'light' : 'dark' });
				const signs = page.locator('.ask:visible');
				await expect(signs.first()).toBeVisible();
				await page.waitForTimeout(300);
				const inSight = await signs.evaluateAll((all) => all.map((sign, i) => ({ i, y: sign.getBoundingClientRect() })).filter(({ y }) => y.top > 40 && y.bottom < innerHeight - 40).map(({ i }) => i));
				expect(inSight.length).toBeGreaterThan(0);
				await remember(page);
				await watchShifts(page);
				// The first, one in the middle and the last one on the screen.
				for (const i of new Set([inSight[0]!, inSight[inSight.length >> 1]!, inSight.at(-1)!])) {
					const words = await ask(signs.nth(i));
					expect(words.length).toBeGreaterThan(8);
					const box = (await helpTip(page).boundingBox())!;
					expect(box.x).toBeGreaterThanOrEqual(0);
					expect(box.x + box.width).toBeLessThanOrEqual(1400);
					expect(box.y).toBeGreaterThanOrEqual(0);
					expect(box.y + box.height).toBeLessThanOrEqual(900);
					await expectStill(page);
				}
				await leave(page);
				await expectStill(page);
				expect(await shifts(page)).toEqual([]);
			});
		}
	}

	test('it answers the keyboard, a press and a finger, and Escape closes only it', async ({ page }) => {
		await openApp(page, 'settings/general');
		const sign = row(page, 'שפה').locator('.ask');
		await remember(page);
		await page.getByRole('combobox', { name: 'שפה' }).focus();
		await page.keyboard.press('Shift+Tab');
		await expect(sign).toBeFocused();
		await expect(helpTip(page)).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(helpTip(page)).toBeHidden();
		await expect(sign).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(helpTip(page)).toBeVisible();
		await page.keyboard.press('Tab');
		await expect(helpTip(page)).toBeHidden();
		// A press keeps the words, and the pointer can go to read them.
		await sign.click();
		await expect(helpTip(page)).toBeVisible();
		const box = (await helpTip(page).boundingBox())!;
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
		await page.waitForTimeout(400);
		await expect(helpTip(page)).toBeVisible();
		await leave(page);
		await expectStill(page);
		// A finger: a first touch shows the words and a second one takes them away.
		await sign.dispatchEvent('pointerdown', { pointerType: 'touch', bubbles: true });
		await expect(helpTip(page)).toBeVisible();
		await sign.dispatchEvent('pointerdown', { pointerType: 'touch', bubbles: true });
		await expect(helpTip(page)).toBeHidden();
	});

	test('a screen reader has the name and the words, and no axe rule is broken while they show', async ({ page }) => {
		for (const theme of ['light', 'dark'] as const) {
			await openApp(page, 'settings/general', { theme });
			const sign = row(page, 'שפה').locator('.ask');
			await expect(sign).toHaveAccessibleName('הסבר על שפה');
			await expect(sign).toHaveAccessibleDescription((await sign.getAttribute('data-tip'))!);
			await ask(sign);
			expect(await axe(page)).toEqual([]);
			await leave(page);
		}
	});

	test('there is no button that opens all the explanations', async ({ page }) => {
		await openApp(page, 'settings/general');
		await expect(page.getByRole('button', { name: 'הסברים', exact: true })).toHaveCount(0);
	});
});

test.describe('a change says "saved" in its own place, and can go back', () => {
	for (const [locale, name] of [['he', 'להמשיך לפעול כשהחלון נסגר'], ['en', 'Keep running when the window closes']] as const) {
		for (const level of levels) {
			test(`nothing moves in the settings, ${level}, ${locale}`, async ({ page }) => {
				await openApp(page, 'settings/general', { level, locale });
				const setting = row(page, name);
				await expect(setting).toBeVisible();
				await page.waitForTimeout(300);
				await remember(page);
				await watchShifts(page);
				await setting.getByRole('switch').click();
				await expect(setting.locator('.saved.on')).toHaveText(locale === 'he' ? 'נשמר' : 'Saved');
				await expect(setting.locator('.back')).toBeVisible();
				await expectStill(page, '.switch');
				// About two seconds, and then only the arrow is left.
				const from = Date.now();
				await expect(setting.locator('.saved.on')).toHaveCount(0);
				expect(Date.now() - from).toBeGreaterThan(1000);
				expect(Date.now() - from).toBeLessThan(3500);
				await expect(setting.locator('.back')).toBeVisible();
				await expectStill(page, '.switch');
				await setting.locator('.back').click();
				await expect(setting.locator('.back')).toBeHidden();
				await expect(setting.getByRole('switch')).toBeFocused();
				await expect(setting.locator('.saved.on')).toHaveCount(0);
				await page.mouse.move(2, 2);
				await expectStill(page);
				expect(await shifts(page)).toEqual([]);
			});
		}
	}

	test('what was not saved says so in the same place, with the reason on hover', async ({ page }) => {
		await openApp(page, 'settings/general');
		const setting = row(page, 'להמשיך לפעול כשהחלון נסגר');
		await expect(setting.getByRole('switch')).toBeEnabled();
		await page.waitForTimeout(300);
		await remember(page);
		await watchShifts(page);
		await page.route('**/api/application', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { message: 'disk full' } }) }) : route.fallback()));
		await setting.getByRole('switch').click();
		const lost = setting.getByRole('button', { name: 'לא נשמר' });
		await expect(lost).toBeVisible();
		await expect(page.locator('.toast')).toHaveCount(0);
		await lost.hover();
		await expect(helpTip(page)).toContainText('disk full');
		await expectStill(page);
		await page.unroute('**/api/application');
		await setting.getByRole('switch').click();
		await expect(setting.locator('.saved.on')).toBeVisible();
		await expect(lost).toBeHidden();
		await page.mouse.move(2, 2);
		await expectStill(page, '.switch');
		expect(await shifts(page)).toEqual([]);
	});

	test('a change to a loaded model: the row, and the bar with "reload" that floats at the bottom', async ({ page }) => {
		await openApp(page, `models/${GEMMA}`);
		await page.locator('.side').getByRole('button', { name: 'טעינה', exact: true }).click();
		await expect(page.locator('.mhead .pill-live')).toBeVisible();
		await page.waitForTimeout(400);
		await remember(page);
		await watchShifts(page);
		await page.getByRole('combobox', { name: 'אורך הקשר' }).selectOption('32768');
		const setting = row(page, 'אורך הקשר');
		await expect(setting.locator('.saved.on')).toBeVisible();
		await expect(page.locator('.banner')).toBeInViewport({ ratio: 1 });
		await expectStill(page);
		await expect(setting.locator('.saved.on')).toHaveCount(0);
		await setting.locator('.back').click();
		await expect(page.locator('.banner')).toHaveCount(0);
		await expect(page.getByRole('combobox', { name: 'אורך הקשר' })).toHaveValue('auto');
		await page.mouse.move(2, 2);
		await expectStill(page);
		expect(await shifts(page)).toEqual([]);
	});

	for (const [width, height] of [[1400, 720], [820, 900], [640, 480]] as const) {
		test(`at the end of a page the bar covers nothing, ${width} by ${height} pixels`, async ({ page }) => {
			await page.setViewportSize({ width, height });
			await openApp(page, 'server', { level: 'developer' });
			const status = await page.evaluate(() => fetch('/api/status').then((answer) => answer.json()));
			await pushLive(page, { status: { ...status, pending: true } });
			for (const route of ['server', 'settings/storage']) {
				await go(page, route);
				// The page before it can still show for a moment.
				await expect(page.locator(route === 'server' ? 'main .sgroup' : '[data-panel="storage"] .sgroup').last()).toBeVisible();
				const bar = page.locator('.float-bar .banner');
				await expect(bar).toBeVisible();
				// How far the bar is under the last group when the page is at its end.
				const room = () =>
					bar.evaluate((node) => {
						for (let part = node.parentElement; part; part = part.parentElement) part.scrollTop = 1e6;
						return node.getBoundingClientRect().top - [...document.querySelectorAll('main .sgroup')].at(-1)!.getBoundingClientRect().bottom;
					});
				await expect.poll(room, { message: route }).toBeGreaterThanOrEqual(0);
			}
		});
	}

	test('the settings of the conversation: a dot and an arrow in a kept place', async ({ page }) => {
		await openApp(page, 'chat', { level: 'advanced' });
		const box = page.locator('.inspector').getByRole('textbox', { name: 'טמפרטורה' });
		await expect(box).toBeVisible();
		await page.waitForTimeout(300);
		await remember(page);
		await box.fill('0.3');
		await box.press('Enter');
		const back = page.locator('.inspector .mine.on');
		await expect(back).toHaveCount(1);
		await expectStill(page, '.range, .range-wrap, .note');
		await back.getByRole('button').click();
		await expect(back).toHaveCount(0);
		await page.mouse.move(2, 2);
		await expectStill(page);
	});
});

test.describe('the strip at the bottom is quiet, and nothing in it jumps', () => {
	for (const locale of locales) {
		for (const level of ['basic', 'advanced'] as const) {
			for (const width of [1400, 820]) {
				test(`a load and an answer, ${level}, ${locale}, ${width} pixels`, async ({ page }) => {
					await page.setViewportSize({ width, height: 900 });
					await openApp(page, 'settings/general', { level, locale, live: engine(QWEN, { value: 'unloaded' }) });
					await expect(slot(page, 'memory')).toBeVisible();
					await expect(slot(page, 'version')).toBeVisible();
					await page.waitForTimeout(300);
					// The words beside the name change with the state. The speed and what comes after it are there while the model is loaded,
					// and stay in their places. So does the memory, always.
					const words = '[data-strip="state"], [data-strip="tier"], .tier, .fill';
					await remember(page);
					await watchShifts(page, words);
					const step = async (topics: Record<string, unknown>, check: () => Promise<void>) => {
						await pushLive(page, topics);
						await check();
						await expectStill(page, words);
					};
					const loading = (part: number, left?: number) => engine(QWEN, { value: 'loading', load: part, progress: { stages: ['text_model'], current: 'text_model', value: part }, elapsed_s: 3, ...(left === undefined ? {} : { left_s: left }) });
					await step(loading(0), async () => void (await expect(slot(page, 'state')).toContainText(locale === 'he' ? 'טוען 0%' : '0%')));
					await step(loading(0.42, 20), async () => void (width > 800 && (await expect(slot(page, 'time')).toHaveText(locale === 'he' ? ', עוד כ-20 שניות' : /20/))));
					await step(loading(0.97, 1), async () => void (await expect(slot(page, 'state')).toContainText('97%')));
					await step(engine(QWEN, { value: 'loaded' }), async () => {
						await expect(slot(page, 'tier')).toContainText(locale === 'he' ? 'דרך SSD' : 'SSD');
						await expect(slot(page, 'time')).toHaveCount(0);
						await expect(slot(page, 'speed')).toContainText('–');
					});
					await remember(page);
					await step(engine(QWEN, { value: 'loaded' }, { speed: 3.1, drive: 182 * MB }), async () => void (await expect(slot(page, 'speed')).toContainText('3.1')));
					await step(engine(QWEN, { value: 'loaded' }, { speed: 104.8, drive: 9 * MB }), async () => void (await expect(slot(page, 'speed')).toContainText('105')));
					// The speed of the last answer stays, in a quiet color.
					await step(engine(QWEN, { value: 'loaded' }, { speed: 104.8, rests: true }), async () => {
						await expect(slot(page, 'speed')).toContainText('105');
						await expect(slot(page, 'speed')).toHaveClass(/rests/);
						await expect(slot(page, 'tier')).toContainText('SSD');
						await expect(slot(page, 'memory')).toContainText('11.2');
					});
					await step(engine(QWEN, { value: 'unloaded' }), async () => void (await expect(slot(page, 'tier')).toHaveCount(0)));
					expect(await shifts(page)).toEqual([]);
				});
			}
		}
	}

	test('at rest it is a name, a dot, the word, the speed of the last answer and the memory, at every level', async ({ page }) => {
		for (const level of levels) {
			await openApp(page, 'settings/general', { level, live: engine(GEMMA, { value: 'loaded' }, { speed: 14.2, rests: true }) });
			await expect(slot(page, 'state').locator('bdi')).toHaveText('Gemma 3 12B');
			await expect(slot(page, 'speed')).toHaveText('14.2 טוקנים/שנ׳');
			await expect(slot(page, 'speed')).toHaveAttribute('data-tip', 'המהירות בתשובה האחרונה');
			await expect(slot(page, 'memory')).toContainText('זיכרון 11.2 מתוך 16GB');
			for (const name of ['tier', 'time', 'drive']) await expect(slot(page, name)).toHaveCount(0);
			await expect(slot(page, 'state')).toContainText('טעון');
		}
	});

	test('in a narrow window the memory is the last to go', async ({ page }) => {
		await page.setViewportSize({ width: 640, height: 900 });
		await openApp(page, 'settings/general', { level: 'advanced', live: engine(QWEN, { value: 'loaded' }, { speed: 3.1, drive: 182 * MB }) });
		await expect(slot(page, 'memory')).toBeInViewport({ ratio: 1 });
		await expect(slot(page, 'tier')).toBeInViewport({ ratio: 1 });
		for (const name of ['speed', 'drive']) await expect(slot(page, name)).toBeHidden();
	});
});

test.describe('a model that loads and an answer do not move the screen', () => {
	// What says the state itself, and moves nothing: the strip, the card of the state and the state beside the name on the model page, the name of the model at the
	// head of the chat with the room beside it, and the last group of the settings of the conversation.
	const changes = '[data-strip="state"], .tier, .fill, .model-chip, .composer-row .spacer, .hint, .insp-section[data-group="model"], .side > .card:last-child, .mhead .pill';
	const grows = /^div\.(side|insp-inner)\b[^"]*"[^"]*" height \S+ > \S+$/;
	for (const [name, route, level] of [
		['library', 'models', 'basic'],
		['model page', `models/${GEMMA}`, 'advanced'],
		['new chat', 'chat', 'basic'],
		['server', 'server', 'advanced']
	] as const) {
		test(name, async ({ page }) => {
			const start = engine(GEMMA, { value: 'loading', load: 0, progress: { stages: ['text_model'], current: 'text_model', value: 0 } });
			// In the library the model goes up to "Loaded now" when its load starts, as the user asked, and from there nothing moves.
			await openApp(page, route, { level, live: name === 'library' ? start : engine(GEMMA, { value: 'unloaded' }) });
			await page.waitForTimeout(500);
			await remember(page);
			await watchShifts(page, changes);
			const seen: string[] = [];
			for (const topics of [
				start,
				engine(GEMMA, { value: 'loading', load: 0.42, progress: { stages: ['text_model'], current: 'text_model', value: 0.42 }, elapsed_s: 9, left_s: 20 }),
				engine(GEMMA, { value: 'loaded' }),
				engine(GEMMA, { value: 'loaded' }, { speed: 12.4 }),
				engine(GEMMA, { value: 'loaded' })
			]) {
				await pushLive(page, topics);
				await page.waitForTimeout(350);
				seen.push(...(await moved(page, changes)));
			}
			expect([...new Set(seen)].filter((line) => !grows.test(line))).toEqual([]);
			expect(await shifts(page)).toEqual([]);
		});
	}

	for (const width of [1400, 820]) {
		test(`a load in the library: inside its row nothing moves, ${width} pixels`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await openApp(page, 'models', { level: 'advanced', live: engine(GEMMA, { value: 'unloaded' }) });
			const one = page.locator(`[data-model="${GEMMA}"]`);
			await expect(one).toBeVisible();
			// The row goes up to "loaded now", so the places are measured from its own corner.
			const places = () =>
				one.evaluate((node) => {
					const corner = node.getBoundingClientRect();
					const of = (find: string) => [...node.querySelectorAll(find)].map((part) => part.getBoundingClientRect()).map((box) => [box.left - corner.left, box.top - corner.top, box.width, box.height].map((value) => Math.round(value)));
					return { row: [corner.width, corner.height].map(Math.round), parts: of('.hex-tile, .mname, .mtags, .caps, .fit, .fit-tag, .memory, .mrow-actions, .mrow-actions button') };
				});
			const before = await places();
			await pushLive(page, engine(GEMMA, { value: 'loading', load: 0.4, elapsed_s: 3, left_s: 4 }));
			await expect(one.locator('.pill-info')).toBeVisible();
			expect(await places()).toEqual(before);
			await pushLive(page, engine(GEMMA, { value: 'loaded' }));
			await expect(one.locator('.pill-live')).toBeVisible();
			const after = await places();
			// A loaded model also has a button that opens a chat, in a kept place.
			expect(after.row).toEqual(before.row);
			expect(after.parts.length).toBe(before.parts.length + 1);
			for (const part of before.parts) expect(after.parts).toContainEqual(part);
		});
	}

	test('a load on the page of the model, at the end of the page: nothing else moves', async ({ page }) => {
		await page.setViewportSize({ width: 820, height: 700 });
		await openApp(page, `models/${QWEN}`, { level: 'basic', live: engine(QWEN, { value: 'unloaded' }) });
		await expect(page.locator('.side .card').last()).toBeVisible();
		await page.waitForTimeout(300);
		const card = '.side > .card:last-child, .side > .card:last-child *, .page-inner, .side-col, .side, .engine-strip *';
		await pushLive(page, engine(QWEN, { value: 'loading', load: 0.4, elapsed_s: 3, left_s: 4 }));
		await expect(page.locator('.side .card.loading')).toBeVisible();
		await page.locator('.side .card.loading button').scrollIntoViewIfNeeded();
		await page.locator('main').evaluate(() => { for (const node of document.querySelectorAll('main, main *')) if (node.scrollHeight > node.clientHeight + 1 && getComputedStyle(node).overflowY !== 'visible') node.scrollTop = node.scrollHeight; });
		await page.waitForTimeout(200);
		await remember(page);
		for (const status of [{ value: 'loaded' }, { value: 'unloaded' }]) {
			await pushLive(page, engine(QWEN, status));
			await expect(page.locator('.side .card.loading')).toHaveCount(0);
			await page.waitForTimeout(200);
			await expectStill(page, card);
		}
		// The first answer of the model brings its speed to the head of the page.
		await pushLive(page, engine(QWEN, { value: 'loaded' }, { speed: 14.2 }));
		await expect(page.locator('[data-speed]')).toBeVisible();
		await page.waitForTimeout(200);
		await expectStill(page, card);
	});
});

test.describe('the right words at the right level', () => {
	for (const locale of locales) {
		for (const level of levels) {
			test(`every setting: its line, and the whole explanation in its "?", ${level}, ${locale}`, async ({ page }) => {
				const text = await words(locale);
				await openApp(page, 'settings/general', { level, locale });
				const wrong: string[] = [];
				for (const panel of panels) {
					if (!levelAtLeast(level, panel.min)) continue;
					await go(page, panel.route);
					if (panel.route.startsWith('models/')) await moreSettings(page);
					const rows = page.locator(`${panel.within} .srow`);
					const first = panel.rows.find(([, , , min]) => levelAtLeast(level, min ?? panel.min));
					if (!first) continue;
					await expect(rows.filter({ hasText: text(first[0]) }).first()).toBeVisible();
					// All the rows of the panel in one reading.
					const shown = await rows.evaluateAll((all) =>
						all
							.filter((node) => node.checkVisibility())
							.map((node) => ({
								title: node.querySelector('.srow-title > span:first-child, .srow-title > bdi')?.textContent?.trim() ?? '',
								lines: [...node.querySelectorAll('.srow-desc')].map((line) => line.textContent?.trim() ?? ''),
								help: node.querySelector<HTMLElement>('.srow-title > .ask')?.dataset.tip ?? ''
							}))
					);
					for (const [title, explains, kind, min, only] of panel.rows) {
						if (only && only !== locale) continue;
						const found = shown.find((item) => item.title === text(title));
						const name = `${panel.route} ${title}`;
						if (!levelAtLeast(level, min ?? panel.min)) {
							if (found) wrong.push(`${name}: shows at ${level}`);
							continue;
						}
						if (!found) {
							wrong.push(`${name}: is not there`);
							continue;
						}
						if (!pattern(locale, explains).test(found.help)) wrong.push(`${name}: the "?" says "${found.help}"`);
						const key = lineKey(explains, kind);
						if (kind !== 'ask' && !key) wrong.push(`${name}: has no line of the kind ${kind}`);
						const inSight = key !== undefined && found.lines.some((line) => pattern(locale, key).test(line));
						const wanted = kind === 'always' || (kind === 'short' && level === 'basic');
						if (inSight !== wanted) wrong.push(`${name}: the line ${wanted ? 'is missing' : 'shows'} at ${level}: ${found.lines.join(' | ')}`);
						if (found.lines.some((line) => pattern(locale, explains).test(line))) wrong.push(`${name}: the whole explanation is on the screen`);
					}
				}
				expect(wrong).toEqual([]);
			});
		}
	}
});

test.describe('a new user finds the next step without the "?"', () => {
	for (const locale of locales) {
		test(`the six tasks, ${locale}`, async ({ page }) => {
			const text = await words(locale);
			const empty = { library: { revision: 5, models: [], directories: [] }, models: { data: [], stale: false } };
			// A first model, from an empty library to its load.
			await openApp(page, 'chat', { locale, live: empty });
			await expect(page.getByText(text('chat.ncNoModel'), { exact: true })).toBeVisible();
			const toModels = page.locator('.new-chat').getByRole('link', { name: text('chat.ncToModels') }).or(page.locator('.new-chat').getByRole('button', { name: text('chat.ncToModels') }));
			await toModels.click();
			await expect(page).toHaveURL(/#\/discover$/);
			await expect(page.getByText(text('suggest.title')).first()).toBeVisible();
			await expect(page.getByRole('button', { name: text('discover.download') }).first()).toBeVisible();
			await openApp(page, 'models', { locale });
			await expect(page.locator('#models-panel').getByRole('button', { name: text('model.load'), exact: true }).first()).toBeVisible();
			// The first message, and why it cannot go out.
			await openApp(page, 'chat', { locale });
			await expect(page.getByText(text('chat.ncTitle'), { exact: true })).toBeVisible();
			await expect(page.locator('[data-composer]')).toHaveAttribute('placeholder', text('chat.placeholder'));
			await expect(page.locator('.model-chip')).toContainText(text('chat.noModel'));
			await expect(slot(page, 'state')).toContainText(text('chat.noModel'));
			// Agents.
			await page.request.post('/api/test/agents', { data: { connectors: { opencode: { installed: true, version: '1.0.4', launch_supported: true } } } });
			await go(page, 'agents');
			await expect(page.getByText(text('screen.agentsSub.always'), { exact: true })).toBeVisible();
			await expect(page.locator('[data-agent="opencode"] .btn').filter({ hasText: text('agents.connect') })).toBeVisible();
			// A setting that changes, and the way back.
			await go(page, 'settings/general');
			const setting = row(page, text('general.background'));
			await setting.getByRole('switch').click();
			await expect(setting.getByRole('button', { name: text('common.toDefault', { name: text('general.background') }) })).toBeVisible();
		});
	}

	test('another model in the middle of a conversation: its name with an arrow is at the head', async ({ page }) => {
		await openApp(page, 'chat', { live: engine(GEMMA, { value: 'loaded' }) });
		const picker = page.locator('.model-chip').filter({ hasText: 'Gemma 3 12B' });
		await expect(picker).toBeVisible();
		await picker.click();
		await expect(page.getByRole('option', { name: /Qwen3/ }).or(page.getByRole('button', { name: /Qwen3 30B/ })).first()).toBeVisible();
	});
});
