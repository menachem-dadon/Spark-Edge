// Wave UI-16, with the motion on: every part that opens also leaves, a second press on the way turns it back from where it is, one
// mark slides between the choices, and the rows of the list go to their new places. This file runs alone, after the other groups
// (run-groups.mjs).
import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import { go, openApp } from './helpers';
import { addProject, composer, loaded, menuOf, open, row, store, toast } from './ui11-helpers';

test.use({ contextOptions: { reducedMotion: 'no-preference' } });

// The plan: a part is out of the page in less than this after the press that closes it, on this computer when it is quiet.
const OUT_MS = 200;
// A busy computer runs the timer and the last step a little later.
const LATE_MS = 80;
// The part of the pictures that the screen can show, which a menu or a window has to draw.
// The computers of GitHub draw without a graphics card, and the search has a large see-through window.
const DRAWN_PART = process.env.CI ? 0.5 : 0.8;

const names = (page: Page) => page.locator('.conv-row .t').allTextContents();
const middle = async (part: Locator) => {
	const box = (await part.boundingBox())!;
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
// Everything stands.
const still = (page: Page) => expect.poll(() => page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === 'running' && Number(animation.effect?.getComputedTiming().endTime) < Infinity).length)).toBe(0);

interface Look {
	// Milliseconds since the start.
	at: number;
	opacity: number;
	scale: number;
	closed: boolean;
}

// Looks at a part after every picture, until stop(). Null: it is not on the page.
async function watch(page: Page, selector: string): Promise<() => Promise<(Look | null)[]>> {
	await page.evaluate((selector) => {
		const looks: unknown[] = [];
		const begin = performance.now();
		const channel = new MessageChannel();
		let on = true;
		channel.port1.onmessage = () => {
			if (!on) return;
			const part = [...document.querySelectorAll<HTMLElement>(selector)].at(-1);
			const style = part && getComputedStyle(part);
			looks.push(style && style.display !== 'none' ? { at: performance.now() - begin, opacity: Number(style.opacity), scale: style.scale === 'none' ? 1 : Number(style.scale), closed: !!part.closest('[data-state="closed"], [inert]') || (part.hasAttribute('popover') && !part.matches(':popover-open')) } : null);
			requestAnimationFrame(() => channel.port2.postMessage(0));
		};
		requestAnimationFrame(() => channel.port2.postMessage(0));
		(window as unknown as { looks: () => unknown[] }).looks = () => ((on = false), looks);
	}, selector);
	return () => page.evaluate(() => (window as unknown as { looks: () => (Look | null)[] }).looks());
}

// How long the part showed after it began to close, and how pale it got meanwhile.
function wayOut(looks: (Look | null)[]): { time: number; pictures: number; palest: number } {
	const out = looks.filter((look): look is Look => look !== null && look.closed);
	return { time: out.length ? out.at(-1)!.at - out[0]!.at : 0, pictures: out.length, palest: Math.min(1, ...out.map((look) => look.opacity)) };
}

test.describe('what opens also leaves (UI-16.2)', () => {
	const chat = async (page: Page) => {
		await open(page);
		await go(page, `chat/${await store(page, 'שיחה', ['שאלה', 'תשובה'])}`);
		await expect(page.locator('.msg-ai .md p')).toBeVisible();
	};
	const escape = (page: Page) => page.keyboard.press('Escape');
	const cases: { name: string; part: string; prepare?: (page: Page) => Promise<void>; opens: (page: Page) => Promise<void>; closes?: (page: Page) => Promise<void> }[] = [
		{ name: 'a menu', part: '.ctx', opens: (page) => menuOf(page, 'שיחה') },
		{ name: 'a menu of a right click', part: '.ctx', opens: (page) => row(page, 'שיחה').click({ button: 'right' }) },
		{ name: 'the list of models', part: '.menu', opens: (page) => page.locator('[data-model-picker], .model-chip').first().click() },
		{ name: 'the search', part: '.palette', opens: (page) => page.keyboard.press('Control+k') },
		{ name: 'a window', part: '.window', opens: async (page) => page.locator('.conv-list').getByRole('button', { name: 'פרויקט חדש' }).click() },
		{ name: 'a tooltip', part: '.tip', opens: async (page) => { await page.locator('[data-toggle="list"]').hover(); await page.waitForTimeout(700); }, closes: (page) => page.mouse.move(600, 400) }
	];
	for (const { name, part, opens, closes = escape } of cases) {
		test(`${name} fades out in less than ${OUT_MS} ms`, async ({ page }) => {
			await chat(page);
			await opens(page);
			await expect(page.locator(part).last()).toBeVisible();
			await still(page);
			const stop = await watch(page, part);
			await closes(page);
			await page.waitForTimeout(500);
			const out = wayOut(await stop());
			await expect(page.locator(part).filter({ visible: true })).toHaveCount(0);
			console.log(`[motion] ${name}: out in ${Math.round(out.time)} ms, ${out.pictures} pictures`);
			expect(out.pictures, 'it did not leave at once').toBeGreaterThan(5);
			expect(out.palest).toBeLessThan(0.3);
			expect(out.time).toBeLessThan(OUT_MS + LATE_MS);
		});
	}

	test('a second press on the way turns it back from where it is', async ({ page }) => {
		await chat(page);
		await page.keyboard.press('Control+k');
		await expect(page.locator('.palette')).toBeVisible();
		await still(page);
		const stop = await watch(page, '.palette');
		await page.keyboard.press('Control+k');
		await page.waitForTimeout(60);
		await page.keyboard.press('Control+k');
		await page.waitForTimeout(700);
		const looks = await stop();
		// It never left the page, it was on its way out, and no picture jumped.
		expect(looks.filter((look) => look === null)).toHaveLength(0);
		const shown = looks as Look[];
		expect(Math.min(...shown.map((look) => look.opacity))).toBeLessThan(0.95);
		expect(shown.at(-1)).toMatchObject({ opacity: 1, scale: 1, closed: false });
		for (let index = 1; index < shown.length; index++) {
			const [before, now] = [shown[index - 1]!, shown[index]!];
			const pictures = Math.max(1, (now.at - before.at) / 8);
			expect(Math.abs(now.opacity - before.opacity) / pictures).toBeLessThan(0.3);
			expect(Math.abs(now.scale - before.scale) / pictures).toBeLessThan(0.03);
		}
		await page.keyboard.type('הגדרות');
		await expect(page.locator('.palette input')).toHaveValue('הגדרות');
	});

	test('the page works at once, while the menu still leaves', async ({ page }) => {
		await chat(page);
		await menuOf(page, 'שיחה');
		await expect(page.locator('.ctx')).toBeVisible();
		await still(page);
		await page.keyboard.press('Escape');
		// A press on the page in the middle of the way out.
		const place = await middle(composer(page));
		await page.mouse.click(place.x, place.y);
		await expect(composer(page)).toBeFocused();
		await page.keyboard.type('שלום');
		await expect(composer(page)).toHaveValue('שלום');
		await page.waitForTimeout(300);
		// The menu that left did not take the focus back.
		await expect(composer(page)).toBeFocused();
	});

	test('a menu whose screen goes away still leaves, and answers nothing', async ({ page }) => {
		await open(page);
		const id = await addProject(page, 'פרויקט');
		await go(page, `chat/project/${id}`);
		await expect(page.locator(`[data-project-view="${id}"]`)).toBeVisible();
		await page.locator(`[data-project-view="${id}"]`).getByRole('button', { name: /פעולות|עוד/ }).first().click();
		await page.getByRole('menuitem', { name: /מחיק/ }).click();
		const question = page.getByRole('alertdialog');
		await expect(question).toBeVisible();
		await still(page);
		const stop = await watch(page, '.dialog');
		await question.getByRole('button').last().click();
		await page.waitForTimeout(600);
		const out = wayOut(await stop());
		expect(out.pictures).toBeGreaterThan(5);
		expect(out.time).toBeLessThan(OUT_MS + LATE_MS);
		await expect(page.locator('.dialog')).toHaveCount(0);
	});

	test('a notice can be thrown away to the side, and one that hardly moved comes back', async ({ page }) => {
		await chat(page);
		await menuOf(page, 'שיחה');
		await page.getByRole('menuitem', { name: 'העברה לסל המחזור' }).click();
		await expect(toast(page)).toBeVisible();
		await still(page);
		const at = await middle(toast(page).locator('span').first());
		const start = (await toast(page).boundingBox())!.x;
		await page.mouse.move(at.x, at.y);
		await page.mouse.down();
		await page.mouse.move(at.x + 24, at.y, { steps: 6 });
		await page.waitForTimeout(150);
		expect((await toast(page).boundingBox())!.x - start, 'it goes with the hand').toBeGreaterThan(8);
		await page.mouse.up();
		await expect.poll(async () => Math.abs((await toast(page).boundingBox())!.x - start)).toBeLessThan(1);
		// It waits while the pointer is on it, as long as that takes.
		await page.waitForTimeout(6500);
		await expect(toast(page)).toBeVisible();
		await page.mouse.down();
		await page.mouse.move(at.x + 260, at.y, { steps: 5 });
		await page.mouse.up();
		await expect(toast(page), 'the throw closes it, not its time').toHaveCount(0, { timeout: 1000 });
		await expect(page.locator('.toast')).toHaveCount(0);
	});
});

test.describe('one mark (UI-16.3)', () => {
	test('slides from the old choice to the new one, turns back on the way, and leaves nothing behind', async ({ page }) => {
		await openApp(page, 'settings/general', { live: loaded });
		await still(page);
		const mark = page.locator('.snav [data-mark]');
		await expect(mark).toHaveCount(0);
		const item = (panel: string) => page.locator(`.snav a[href$="/${panel}"]`);
		const [first, last] = [(await item('general').boundingBox())!.y, (await item('about').boundingBox())!.y];
		const places = await page.evaluate(async () => {
			const seen: number[] = [];
			document.querySelector<HTMLElement>('.snav a[href$="/about"]')!.click();
			const from = performance.now();
			while (performance.now() - from < 900) {
				await new Promise(requestAnimationFrame);
				const mark = document.querySelector('.snav [data-mark]');
				if (mark) seen.push(mark.getBoundingClientRect().top);
			}
			return seen;
		});
		expect(places.length).toBeGreaterThan(15);
		expect(places[0]!).toBeLessThan(first + (last - first) / 2);
		expect(Math.max(...places)).toBeGreaterThan(last - 6);
		await expect(mark).toHaveCount(0);
		// The other way, and back before it arrives.
		await item('general').click();
		await page.waitForTimeout(60);
		await item('about').click();
		await expect(mark).toHaveCount(0);
		await expect(item('about')).toHaveAttribute('aria-current', /page|true/);
	});
});

test.describe('the list of conversations (UI-16.7)', () => {
	// The place of every row, after every picture, while `run` runs.
	async function follow(page: Page, run: () => Promise<void>): Promise<Record<string, number>[]> {
		await page.evaluate(() => {
			const seen: Record<string, number>[] = [];
			let on = true;
			const look = () => {
				if (!on) return;
				seen.push(Object.fromEntries([...document.querySelectorAll('.conv-row:not([data-leaves])')].map((row) => [row.querySelector('.t')?.textContent ?? '', row.getBoundingClientRect().top])));
				requestAnimationFrame(look);
			};
			requestAnimationFrame(look);
			(window as unknown as { rows: () => unknown }).rows = () => ((on = false), seen);
		});
		await run();
		await page.waitForTimeout(800);
		return page.evaluate(() => (window as unknown as { rows: () => Record<string, number>[] }).rows());
	}

	async function several(page: Page): Promise<string[]> {
		await open(page);
		const all = ['אחת', 'שתיים', 'שלוש', 'ארבע', 'חמש'];
		for (const name of all) await store(page, name, ['שאלה', 'תשובה']);
		await expect(row(page, 'חמש')).toBeVisible();
		await still(page);
		return all;
	}

	test('a pinned conversation slides up with the same row, and the others make room', async ({ page }) => {
		const all = await several(page);
		await row(page, 'אחת').evaluate((part) => ((part as unknown as { mine: boolean }).mine = true));
		const looks = await follow(page, async () => {
			await menuOf(page, 'אחת');
			await page.getByRole('menuitem', { name: 'הצמדה', exact: true }).click();
		});
		expect(await row(page, 'אחת').evaluate((part) => (part as unknown as { mine?: boolean }).mine)).toBe(true);
		for (const name of all) {
			const way = looks.map((look) => look[name]!);
			const whole = Math.abs(way.at(-1)! - way[0]!);
			expect(whole, name).toBeGreaterThan(10);
			const steps = way.slice(1).map((place, index) => Math.abs(place - way[index]!));
			expect(steps.filter((step) => step > 0.2).length, name).toBeGreaterThan(8);
			// No picture takes more than a third of the way.
			expect(Math.max(...steps), name).toBeLessThan(Math.max(24, whole / 3));
		}
	});

	test('a deleted conversation fades in its place and the rows under it close the gap', async ({ page }) => {
		await several(page);
		await menuOf(page, 'ארבע');
		const place = (await row(page, 'ארבע').boundingBox())!.y;
		// It is there for a tenth of a second, so the page itself looks.
		await page.evaluate(() => {
			const tops: number[] = [];
			(window as unknown as { tops: number[] }).tops = tops;
			const look = () => {
				const row = document.querySelector('.conv-row[data-leaves]');
				if (row) tops.push(row.getBoundingClientRect().top);
				requestAnimationFrame(look);
			};
			look();
		});
		await page.getByRole('menuitem', { name: 'העברה לסל המחזור' }).click();
		await expect(row(page, 'ארבע')).toHaveCount(0);
		const tops = await page.evaluate(() => (window as unknown as { tops: number[] }).tops);
		expect(tops.length).toBeGreaterThan(3);
		for (const top of tops) expect(Math.abs(top - place)).toBeLessThan(1);
		await expect.poll(async () => Math.abs((await row(page, 'שלוש').boundingBox())!.y - place)).toBeLessThan(1);
	});

	test('the first list is there at once, and in a list of thousands only the rows in sight move', async ({ page }) => {
		test.setTimeout(120_000);
		await open(page);
		await page.request.post('/api/test/chat', { data: { many: 2000 } });
		await page.reload();
		await expect(page.locator('.conv-row').first()).toBeVisible({ timeout: 30_000 });
		expect(await page.evaluate(() => document.querySelector('.convs')!.getAnimations({ subtree: true }).length)).toBe(0);
		await page.waitForTimeout(800);
		// Only the rows in sight and a few around them are in the page.
		expect(await page.locator('.conv-row').count()).toBeLessThan(120);
		await expect(page.locator('.conv-row').first()).toHaveAttribute('aria-setsize', '2000');
		const name = (await page.locator('.conv-row .t').nth(5).textContent())!;
		await page.locator('.conv-row').nth(5).click({ button: 'right' });
		const moving = await page.evaluate(async () => {
			[...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent?.trim() === 'הצמדה')!.click();
			let most = 0;
			const from = performance.now();
			while (performance.now() - from < 1500) {
				await new Promise(requestAnimationFrame);
				most = Math.max(most, [...document.querySelectorAll('.convs > *')].filter((row) => row.getAnimations().length).length);
			}
			return most;
		});
		await expect.poll(async () => (await names(page))[0]).toBe(name);
		expect(moving).toBeGreaterThan(3);
		expect(moving).toBeLessThan(60);
	});

	test('a row that is let go slides on to its place', async ({ page }) => {
		await several(page);
		for (const name of ['אחת', 'שתיים', 'שלוש']) {
			await menuOf(page, name);
			await page.getByRole('menuitem', { name: 'הצמדה', exact: true }).click();
			await expect(row(page, name).locator('a svg').first()).toBeVisible();
			await still(page);
		}
		const at = await middle(row(page, 'שלוש'));
		await page.mouse.move(at.x, at.y);
		await page.mouse.down();
		await page.mouse.move(at.x, at.y + 50, { steps: 12 });
		await page.waitForTimeout(250);
		// The row is under the hand, and the next one took its place.
		expect(Math.abs((await middle(row(page, 'שלוש'))).y - at.y - 50)).toBeLessThan(2);
		expect(Math.abs((await middle(row(page, 'שתיים'))).y - at.y)).toBeLessThan(1);
		const looks = await follow(page, () => page.mouse.up());
		const way = looks.map((look) => look['שלוש']!);
		for (let index = 1; index < way.length; index++) expect(Math.abs(way[index]! - way[index - 1]!)).toBeLessThan(8);
		expect(await names(page)).toEqual(['שתיים', 'שלוש', 'אחת', 'חמש', 'ארבע']);
	});
});

test('a part that opens grows, and a second press turns it back from the same height (UI-16.6)', async ({ page }) => {
	await open(page);
	const group = page.locator('.inspector details').first();
	const height = () => group.evaluate((part) => part.getBoundingClientRect().height);
	const full = await height();
	const heights = await group.evaluate(async (part) => {
		const summary = part.querySelector('summary')!;
		const seen: number[] = [];
		const look = async (time: number) => {
			const from = performance.now();
			while (performance.now() - from < time) {
				await new Promise(requestAnimationFrame);
				seen.push(part.getBoundingClientRect().height);
			}
		};
		summary.click();
		await look(90);
		const turn = seen.length;
		summary.click();
		await look(900);
		return { turn, seen };
	});
	const { turn, seen } = heights;
	expect(seen[turn - 1]!).toBeLessThan(full - 3);
	expect(Math.abs(seen[turn]! - seen[turn - 1]!)).toBeLessThan(full / 4);
	expect(Math.abs(seen.at(-1)! - full)).toBeLessThan(1);
	expect(new Set(seen.map((value) => Math.round(value))).size).toBeGreaterThan(8);
});

interface TraceEvent {
	name: string;
	ts: number;
}

// The pictures that the browser really drew while `run` ran, from its mark "spark:moves" and for `time` milliseconds.
async function pictures(cdp: CDPSession, time: number, run: () => Promise<void>): Promise<number> {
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
	return events.filter((event) => event.name === 'DrawFrame' && event.ts >= start && event.ts < start + time * 1000).length;
}

test('a menu and a window draw the pictures of their way in and out', async ({ page, context }) => {
	test.setTimeout(120_000);
	await open(page);
	await go(page, `chat/${await store(page, 'שיחה', Array.from({ length: 20 }, (_, index) => `Message ${index} with a few words, and **bold** ones.`))}`);
	await expect(page.locator('.msg-ai .md p').last()).toBeVisible();
	await page.waitForTimeout(800);
	const cdp = await context.newCDPSession(page);
	const most = (time: number) =>
		pictures(cdp, time, () =>
			page.evaluate(async (time) => {
				const dot = document.body.appendChild(document.createElement('div'));
				dot.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 8px; height: 8px; background: red;';
				const animation = dot.animate([{ transform: 'none' }, { transform: 'translateX(200px)' }], { duration: 400, iterations: Infinity });
				await animation.ready;
				await new Promise(requestAnimationFrame);
				performance.mark('spark:moves');
				await new Promise((next) => setTimeout(next, time + 100));
				dot.remove();
			}, time)
		);
	// The mark is where the part first shows, or first closes.
	const moves = (selector: string, state: 'open' | 'closed') =>
		page.evaluate(({ selector, state }) => {
			const look = () => (document.querySelector(`${selector}[data-state="${state}"], [data-state="${state}"] ${selector}`) ? void requestAnimationFrame(() => performance.mark('spark:moves')) : void requestAnimationFrame(look));
			look();
		}, { selector, state });
	const enough = (all: number) => Math.floor(all * DRAWN_PART);
	const [longest, shortest] = [await most(250), await most(140)];
	expect(longest).toBeGreaterThan(8);
	const drawn: Record<string, string> = {};
	const low: string[] = [];
	for (const [name, part, opens] of [
		['menu', '.ctx', () => page.keyboard.press('Shift+F10')],
		['search', '.palette', () => page.keyboard.press('Control+k')]
	] as const) {
		// The first opening since the start loads its part.
		await row(page, 'שיחה').locator('a').focus();
		await opens();
		await expect(page.locator(part)).toBeVisible();
		await still(page);
		await page.keyboard.press('Escape');
		await expect(page.locator(part)).toHaveCount(0);
		let [into, out] = [0, 0];
		// The best of three counts, as other work on the computer can take pictures from one of them.
		for (let count = 0; count < 3 && (into < enough(longest) || out < enough(shortest)); count++) {
			await expect(page.locator(part)).toHaveCount(0);
			await row(page, 'שיחה').locator('a').focus();
			const inNow = await pictures(cdp, 250, async () => {
				await moves(part, 'open');
				await opens();
				await page.waitForTimeout(500);
			});
			const outNow = await pictures(cdp, 140, async () => {
				await moves(part, 'closed');
				await page.keyboard.press('Escape');
				await page.waitForTimeout(350);
			});
			[into, out] = [Math.max(into, inNow), Math.max(out, outNow)];
		}
		drawn[name] = `in ${into}/${longest}, out ${out}/${shortest}`;
		if (into < enough(longest)) low.push(`${name} in`);
		if (out < enough(shortest)) low.push(`${name} out`);
	}
	console.log(`[motion] pictures: ${JSON.stringify(drawn)}`);
	expect(low).toEqual([]);
});
