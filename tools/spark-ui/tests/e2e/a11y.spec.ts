// Wave UI-8: accessibility of the whole app. axe (WCAG 2.2 AA) on every screen at every level, in both themes and
// both languages, with the command palette; the contrast of every text; the focus; and what screen readers hear.
import { expect, test } from '@playwright/test';
import { lowContrast } from './contrast';
import { axe, go, openApp, type Level } from './helpers';
import { busyEngine, screensAt, seedConversation, visit } from './screens';

const levels: Level[] = ['basic', 'advanced', 'developer'];

for (const locale of ['he', 'en'] as const) {
	for (const theme of ['light', 'dark'] as const) {
		for (const level of levels) {
			test(`axe on every screen: ${level} level, ${theme} theme, ${locale}`, async ({ page }) => {
				test.setTimeout(180_000);
				await openApp(page, 'chat', { level, theme, locale, live: busyEngine() });
				const conversation = await seedConversation(page);
				const problems: string[] = [];
				for (const screen of screensAt(level)) {
					await visit(page, screen, conversation);
					problems.push(...(await axe(page)).map((item) => `${screen.name}: ${item}`));
				}
				await page.keyboard.press('Control+k');
				await expect(page.getByRole('dialog')).toBeVisible();
				problems.push(...(await axe(page)).map((item) => `palette: ${item}`));
				expect(problems).toEqual([]);
			});
		}
	}
}

for (const theme of ['light', 'dark'] as const) {
	test(`every text on every screen reaches AA contrast, also on see-through backgrounds, ${theme} theme`, async ({ page }) => {
		test.setTimeout(180_000);
		await openApp(page, 'chat', { level: 'developer', theme, live: busyEngine() });
		const conversation = await seedConversation(page);
		const problems: string[] = [];
		for (const screen of screensAt('developer')) {
			await visit(page, screen, conversation);
			problems.push(...(await lowContrast(page)).map((item) => `${screen.name}: ${item}`));
		}
		await page.keyboard.press('Control+k');
		await expect(page.getByRole('dialog')).toBeVisible();
		problems.push(...(await lowContrast(page)).map((item) => `palette: ${item}`));
		expect(problems).toEqual([]);
	});
}

// The element in focus has a ring of 2 px or more (WCAG 2.4.7), and nothing of the app covers it whole (2.4.11).
async function focusProblem(page: import('@playwright/test').Page): Promise<string | null> {
	return page.evaluate(() => {
		const element = document.activeElement as HTMLElement | null;
		if (!element || element === document.body) return null;
		const name = `${element.tagName.toLowerCase()}${element.id ? '#' + element.id : ''}.${[...element.classList].filter((c) => !c.startsWith('svelte-')).join('.')} "${(element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 30)}"`;
		const ringOf = (target: Element, pseudo?: string) => {
			const style = getComputedStyle(target, pseudo);
			return (style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2) || style.boxShadow !== 'none';
		};
		// A rule of the app that styles this box because the focus is in it (:focus-within), as the message box does.
		const focusRule = (target: Element) => {
			const rules = (list: CSSRuleList): boolean =>
				[...list].some((rule) => {
					if (rule instanceof CSSStyleRule && rule.selectorText.includes(':focus')) {
						try {
							if (target.matches(rule.selectorText)) return true;
						} catch {
							return false;
						}
					}
					return 'cssRules' in rule && rules((rule as CSSGroupingRule).cssRules);
				});
			return [...document.styleSheets].some((sheet) => rules(sheet.cssRules));
		};
		// The ring is on the element, on its ::after (a link that covers a whole row), on a box around it, or on a part next to it
		// (the track of a slider).
		let ring = ringOf(element) || ringOf(element, '::after') || ringOf(element, '::before');
		for (let node = element.parentElement, depth = 0; !ring && node && depth < 3; node = node.parentElement, depth++) {
			ring = [node, ...node.children].some((part) => ringOf(part) && focusRule(part));
		}
		if (!ring) return `${name}: no focus ring`;
		const box = element.getBoundingClientRect();
		const points = [
			[box.left + box.width / 2, box.top + box.height / 2],
			[box.left + 2, box.top + 2],
			[box.right - 2, box.top + 2],
			[box.left + 2, box.bottom - 2],
			[box.right - 2, box.bottom - 2]
		];
		const seen = points.some(([x = 0, y = 0]) => {
			if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
			const top = document.elementFromPoint(x, y);
			return top !== null && (element.contains(top) || top.contains(element));
		});
		return seen ? null : `${name}: hidden under another part of the window`;
	});
}

test('the focus is always seen: a ring on every stop of Tab, on every screen, never under another part', async ({ page }) => {
	test.setTimeout(240_000);
	await openApp(page, 'chat', { level: 'developer', live: busyEngine() });
	const conversation = await seedConversation(page);
	const problems = new Set<string>();
	for (const screen of screensAt('developer')) {
		await visit(page, screen, conversation);
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		const stops = new Set<string>();
		for (let step = 0; step < 45; step++) {
			await page.keyboard.press('Tab');
			const id = await page.evaluate(() => {
				const element = document.activeElement as HTMLElement | null;
				if (!element) return '';
				element.dataset.focusStop ??= String(Math.random());
				return element.dataset.focusStop;
			});
			if (stops.has(id)) break;
			stops.add(id);
			const problem = await focusProblem(page);
			if (problem) problems.add(`${screen.name}: ${problem}`);
		}
	}
	expect([...problems]).toEqual([]);
});

test('screen readers hear the name of each screen once, and the end of an answer', async ({ page }) => {
	await openApp(page, 'chat', { live: busyEngine() });
	await expect(page).toHaveTitle('שיחות · שיחה חדשה - Spark Edge');
	await go(page, 'models');
	await expect(page).toHaveTitle('מודלים - Spark Edge');
	await expect(page.locator('#svelte-announcer')).toHaveText('מודלים - Spark Edge');
	await go(page, 'settings/appearance');
	await expect(page.locator('#svelte-announcer')).toHaveText('הגדרות - Spark Edge');

	await go(page, 'chat');
	await page.request.post('/api/test/chat', { data: { reply: 'A short answer.', chunk: 40 } });
	const composer = page.getByRole('textbox', { name: 'הודעה' });
	await composer.fill('Hello');
	await composer.press('Enter');
	await expect(page.locator('.msg-ai').last()).toContainText('A short answer.');
	await expect(page.locator('.gen-status [role="status"]')).toHaveText('התשובה הסתיימה');
	await expect(page).toHaveTitle(/^שיחות · .+ - Spark Edge$/);
});

test('the mark of a new chat stands still, in the colors of the theme', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'no-preference' });
	await openApp(page, 'chat', { live: busyEngine() });
	const mark = page.locator('.new-chat .brand-mark');
	await expect(mark).toBeVisible();
	const image = () => mark.evaluate((item) => getComputedStyle(item).backgroundImage);
	const light = await image();
	expect(light).toContain('spark-edge-glyph-light-surface');
	await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
	const dark = await image();
	expect(dark).toContain('spark-edge-glyph');
	expect(dark).not.toContain('light-surface');
	for (const value of [light, dark]) {
		const address = /url\("?([^")]+)"?\)/.exec(value)?.[1] ?? '';
		const response = await page.request.get(address);
		expect(response.status()).toBe(200);
		expect(response.headers()['content-type']).toBe('image/svg+xml');
	}
});

for (const way of ['the setting of the app', 'the choice of Windows'] as const) {
	test(`less motion stops every animation and the floating mark: ${way}`, async ({ page }) => {
		await page.emulateMedia({ reducedMotion: way === 'the choice of Windows' ? 'reduce' : 'no-preference' });
		// Every movement that the code starts is written down, so a short one is not missed between two looks.
		await page.addInitScript(() => {
			const moves: string[] = ((window as unknown as { moves: string[] }).moves = []);
			const animate = Element.prototype.animate;
			Element.prototype.animate = function (frames, options) {
				const text = JSON.stringify(frames) ?? '';
				if (/"(transform|translate|scale|rotate)"/.test(text)) moves.push(`${this.outerHTML.slice(0, 120)} ${text.slice(0, 200)}`);
				return animate.call(this, frames, options);
			};
		});
		await openApp(page, 'settings/appearance', { level: 'developer', live: busyEngine() });
		if (way === 'the setting of the app') {
			const saved = page.waitForResponse((response) => response.url().includes('/api/ui-preferences') && response.request().method() !== 'GET');
			await page.getByRole('switch', { name: 'צמצום תנועה' }).click();
			await saved;
			await expect(page.locator('html')).toHaveClass(/reduce-motion/);
		}
		const moves = () => page.evaluate(() => (window as unknown as { moves: string[] }).moves.splice(0));
		await moves();
		// A short fade in place is what less motion has instead of a movement (wave UI-14).
		const running = () =>
			page.evaluate(() => {
				const shortFade = (effect: AnimationEffect | null) => {
					const { duration, iterations } = effect!.getTiming();
					const changes = (effect as KeyframeEffect).getKeyframes().flatMap((frame) => Object.keys(frame).filter((name) => !['offset', 'computedOffset', 'easing', 'composite'].includes(name)));
					return Number(duration) <= 100 && iterations === 1 && changes.every((name) => name === 'opacity');
				};
				return document.getAnimations().filter((animation) => animation.playState === 'running' && !shortFade(animation.effect)).length;
			});
		// The About page: the mark that floats is the still image.
		await go(page, 'settings/about');
		const mark = page.locator('[data-panel="about"] .brand-mark').first();
		await expect(mark).toBeVisible();
		const image = await mark.evaluate((item) => getComputedStyle(item).backgroundImage);
		expect(image).toContain('spark-edge-glyph');
		expect(image).not.toContain('ambient');
		expect(await running()).toBe(0);
		await go(page, 'chat');
		await expect(page.locator('.new-chat')).toBeVisible();
		expect(await running()).toBe(0);
		// An answer being written: the dots and the line do not move.
		await page.request.post('/api/test/chat', { data: { reply: 'A slow answer that takes a while to write, word by word.', chunk: 2, delayMs: 120 } });
		const composer = page.getByRole('textbox', { name: 'הודעה' });
		await composer.fill('Hello');
		await composer.press('Enter');
		await expect(page.locator('.msg-ai.streaming')).toBeVisible();
		expect(await running()).toBe(0);
		// The palette and the activity charts.
		await page.keyboard.press('Control+k');
		await expect(page.getByRole('dialog')).toBeVisible();
		expect(await running()).toBe(0);
		await page.keyboard.press('Escape');
		await go(page, 'activity');
		await expect(page.locator('#activity-tab-engine[aria-selected="true"]')).toBeVisible();
		expect(await running()).toBe(0);
		expect(await moves()).toEqual([]);
	});
}
