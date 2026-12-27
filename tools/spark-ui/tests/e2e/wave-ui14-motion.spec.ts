// Wave UI-14: what a side panel costs while it moves, with the motion on. The rest of the tests run with less motion, so a panel
// that jumps passes there. This file runs alone, after the other groups (run-groups.mjs).
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { go, openApp } from './helpers';
import { loaded, store } from './ui11-helpers';

// The time that the plan measures a panel in.
const WAY_MS = 300;
// 30 pictures of the 36 that a 120 Hz screen has in this time. On another screen, the same part of what it can show.
const DRAWN_PART = 30 / 36;
// How much of the window may jump in one press. Before this wave it was 0.08 to 0.10 in a wide window.
const SHIFT = 0.005;
// Where the column of the text gets wider or narrower with a panel, its words wrap again and the lines above them move once. It
// was 0.37 to 0.46 there.
const SHIFT_WRAPS = 0.08;

test.use({ contextOptions: { reducedMotion: 'no-preference' } });

const long = (pairs: number) =>
	Array.from({ length: pairs * 2 }, (_, index) =>
		index % 2
			? `Answer ${index}. The engine reads the experts it needs from the drive and keeps the hot ones in memory, so a large model runs on a small computer.\n\n- a first point\n- a second point, with **bold** text and \`code\` in a line that is long enough to wrap when the column is narrow\n\n${index % 3 ? '' : '```python\ndef total(values):\n    return sum(values)\n```\n\n'}One more paragraph with enough words for two lines at this width of the window, and maybe three beside both panels.`
			: `Question ${index}: how does the cache of experts work?`
	);

interface TraceEvent {
	name: string;
	ts: number;
}

// The times, in milliseconds, of the pictures that the browser really drew while `run` ran. A count of animation frames in the
// page misses them: the panels move without the page.
async function pictures(cdp: CDPSession, run: () => Promise<void>): Promise<number[]> {
	const events: TraceEvent[] = [];
	const collect = ({ value }: { value: unknown[] }) => void events.push(...(value as TraceEvent[]));
	cdp.on('Tracing.dataCollected', collect);
	await cdp.send('Tracing.start', { transferMode: 'ReportEvents', categories: 'disabled-by-default-devtools.timeline.frame,blink.user_timing' });
	await run();
	const done = new Promise((next) => cdp.once('Tracing.tracingComplete', next));
	await cdp.send('Tracing.end');
	await done;
	cdp.off('Tracing.dataCollected', collect);
	const start = events.find((event) => event.name === 'spark:moves')?.ts ?? 0;
	return events.filter((event) => event.name === 'DrawFrame' && event.ts >= start).map((event) => (event.ts - start) / 1000).sort((a, b) => a - b);
}

const inWay = (times: number[]) => times.filter((time) => time < WAY_MS).length;

// Presses a button, and marks the moment when the parts begin to move.
async function press(page: Page, side: string): Promise<void> {
	await page.evaluate(async (name) => {
		document.querySelector<HTMLElement>(`[data-toggle="${name}"]`)!.click();
		await new Promise(requestAnimationFrame);
		await new Promise(requestAnimationFrame);
		performance.mark('spark:moves');
	}, side);
	await page.waitForTimeout(650);
}

for (const slow of [1, 4]) {
	test(`a panel that opens or closes draws every picture of its way${slow > 1 ? `, on a computer ${slow} times slower` : ''}`, async ({ page, context }) => {
		test.setTimeout(120_000);
		await openApp(page, 'chat', { live: loaded });
		await go(page, `chat/${await store(page, 'long', long(20))}`);
		await expect(page.locator('.msg-ai .md p').last()).toBeVisible();
		await page.waitForTimeout(500);
		const cdp = await context.newCDPSession(page);
		// What this screen can show at most: one small part that moves without an end.
		const most = inWay(
			await pictures(cdp, async () => {
				await page.evaluate(async () => {
					const dot = document.body.appendChild(document.createElement('div'));
					dot.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 8px; height: 8px; background: red;';
					const animation = dot.animate([{ transform: 'none' }, { transform: 'translateX(200px)' }], { duration: 400, iterations: Infinity });
					await animation.ready;
					await new Promise(requestAnimationFrame);
					performance.mark('spark:moves');
					await new Promise((next) => setTimeout(next, 450));
					dot.remove();
				});
			})
		);
		expect(most).toBeGreaterThan(10);
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
		const drawn: Record<string, number> = {};
		for (const [side, way] of [['inspector', 'closes'], ['inspector', 'opens'], ['list', 'closes'], ['list', 'opens']] as const) {
			drawn[`${side} ${way}`] = inWay(await pictures(cdp, () => press(page, side)));
		}
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
		console.log(`[motion] pictures in ${WAY_MS} ms, computer x${slow}: ${JSON.stringify(drawn)} of ${most}`);
		for (const [name, count] of Object.entries(drawn)) expect(count, name).toBeGreaterThanOrEqual(Math.floor(most * DRAWN_PART));
	});
}

test('the first opening of a panel since the start is as smooth as the next ones', async ({ page, context }) => {
	await openApp(page, 'chat', { live: loaded, inspector: false });
	await go(page, `chat/${await store(page, 'long', long(20))}`);
	await expect(page.locator('.msg-ai .md p').last()).toBeVisible();
	await page.waitForTimeout(1000);
	const cdp = await context.newCDPSession(page);
	const first = inWay(await pictures(cdp, () => press(page, 'inspector')));
	await press(page, 'inspector');
	const next = inWay(await pictures(cdp, () => press(page, 'inspector')));
	console.log(`[motion] pictures in ${WAY_MS} ms, first opening: ${first}, the next one: ${next}`);
	expect(first).toBeGreaterThanOrEqual(Math.floor(next * DRAWN_PART));
});

for (const [width, locale, most] of [[1400, 'he', SHIFT_WRAPS], [1536, 'he', SHIFT], [1536, 'en', SHIFT], [1700, 'he', SHIFT]] as const) {
	test(`nothing jumps when a panel opens or closes, ${width} wide, ${locale}`, async ({ page }) => {
		await page.setViewportSize({ width, height: 900 });
		await openApp(page, 'chat', { live: loaded, locale });
		await go(page, `chat/${await store(page, 'long', long(30))}`);
		await expect(page.locator('.msg-ai .md p').last()).toBeVisible();
		// The messages above are drawn while the window is idle (wave UI-15). They move the list and the text back together, which
		// the browser counts as a jump.
		await expect(page.locator('.msgs .spacer')).toHaveCount(0, { timeout: 20_000 });
		await page.waitForTimeout(500);
		const shifts: Record<string, number> = {};
		for (const [side, way] of [['inspector', 'closes'], ['inspector', 'opens'], ['list', 'closes'], ['list', 'opens']] as const) {
			const shift = await page.evaluate(async (name) => {
				let sum = 0;
				const add = (entries: PerformanceEntryList) => entries.forEach((entry) => (sum += (entry as unknown as { value: number }).value));
				const observer = new PerformanceObserver((list) => add(list.getEntries()));
				observer.observe({ type: 'layout-shift', buffered: false });
				document.querySelector<HTMLElement>(`[data-toggle="${name}"]`)!.click();
				await new Promise((next) => setTimeout(next, 800));
				add(observer.takeRecords());
				observer.disconnect();
				return sum;
			}, side);
			shifts[`${side} ${way}`] = Number(shift.toFixed(4));
		}
		console.log(`[motion] shift at ${width} ${locale}: ${JSON.stringify(shifts)}`);
		for (const [name, shift] of Object.entries(shifts)) expect(shift, name).toBeLessThan(most);
	});
}
