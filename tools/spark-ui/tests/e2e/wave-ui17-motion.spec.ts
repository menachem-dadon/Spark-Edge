// Wave UI-17, with the motion on: a screen of another area rises a little and clears, works from its first picture, and the window
// opens in one step. This file runs alone, after the other groups (run-groups.mjs).
import { expect, test, type Page } from '@playwright/test';
import { go, openApp } from './helpers';

test.use({ contextOptions: { reducedMotion: 'no-preference' } });

// The plan: the way to a screen after a hover on its button, on this computer when it is quiet. A busy one gets some more.
const WAY_MS = 200;
const LATE_MS = 100;

interface Look {
	opacity: number;
	y: number;
	animated: number;
}

// What the screen looks like in every picture after the next press.
async function watch(page: Page): Promise<() => Promise<Look[]>> {
	await page.evaluate(() => {
		const looks: Look[] = [];
		const old = document.querySelector('main.content > :not(.away)');
		interface Look {
			opacity: number;
			y: number;
			animated: number;
		}
		let on = true;
		const tick = () => {
			if (!on) return;
			const now = document.querySelector<HTMLElement>('main.content > :not(.away)');
			if (now && now !== old) {
				const style = getComputedStyle(now);
				looks.push({ opacity: Number(style.opacity), y: style.translate === 'none' ? 0 : Number.parseFloat(style.translate.split(' ')[1] ?? '0'), animated: now.getAnimations().length });
			}
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
		(window as unknown as { looks: () => Look[] }).looks = () => ((on = false), looks);
	});
	return () => page.evaluate(() => (window as unknown as { looks: () => Look[] }).looks());
}

test('a screen of another area rises and clears, and stands in the end', async ({ page }) => {
	await openApp(page, 'chat');
	await go(page, 'models');
	await go(page, 'chat');
	await page.waitForTimeout(500);
	const looks = await watch(page);
	await page.locator('.rail [data-area="models"]').click();
	await page.waitForTimeout(700);
	const seen = await looks();
	expect(seen.length).toBeGreaterThan(3);
	expect(seen[0]!.animated).toBeGreaterThan(0);
	expect(seen[0]!.opacity).toBeLessThan(0.9);
	expect(Math.max(...seen.map((look) => look.y))).toBeGreaterThan(1);
	expect(Math.max(...seen.map((look) => look.y))).toBeLessThanOrEqual(8);
	expect(seen.at(-1)).toEqual({ opacity: 1, y: 0, animated: 0 });
});

test('the inner pages of one area change with no motion', async ({ page }) => {
	await openApp(page, 'settings');
	await page.waitForTimeout(500);
	await go(page, 'settings/about');
	expect(await page.evaluate(() => document.querySelector('main.content > :not(.away)')!.getAnimations().length)).toBe(0);
});

test('the first screen of the window has no entrance', async ({ page }) => {
	await page.addInitScript(() => {
		const seen: number[] = [];
		(window as unknown as { seen: number[] }).seen = seen;
		const tick = () => {
			const screen = document.querySelector('main.content > :not(.away)');
			if (screen) seen.push(screen.getAnimations().length);
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
	await openApp(page, 'chat');
	await page.waitForTimeout(300);
	const seen = await page.evaluate(() => (window as unknown as { seen: number[] }).seen);
	expect(seen.length).toBeGreaterThan(0);
	expect(Math.max(...seen)).toBe(0);
});

test('after a hover, a press shows each screen soon', async ({ page }) => {
	await openApp(page, 'chat', { level: 'advanced' });
	const times: Record<string, number> = {};
	for (const area of ['models', 'agents', 'tools', 'server', 'activity', 'settings']) {
		const button = page.locator(`.rail [data-area="${area}"]`);
		await page.evaluate(() => {
			const old = [...document.querySelectorAll('main h1')].find((node) => node.checkVisibility());
			(window as unknown as { way: Promise<number> }).way = new Promise((resolve) => {
				addEventListener(
					'click',
					() => {
						const from = performance.now();
						const look = () => {
							const now = [...document.querySelectorAll('main h1')].find((node) => node.checkVisibility());
							if (now && now !== old) resolve(performance.now() - from);
							else requestAnimationFrame(look);
						};
						requestAnimationFrame(look);
					},
					{ once: true, capture: true }
				);
			});
		});
		await button.hover();
		await page.waitForTimeout(250);
		await button.click();
		times[area] = Math.round(await page.evaluate(() => (window as unknown as { way: Promise<number> }).way));
		await page.waitForTimeout(400);
	}
	console.log(`[ui17] first way after a hover, ms: ${JSON.stringify(times)}`);
	for (const [area, time] of Object.entries(times)) expect(time, area).toBeLessThan(WAY_MS + LATE_MS);
});
