// Wave UI-14: the motion engine and the side panels, with the motion on. The frames are counted in wave-ui14-motion.spec.ts.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { axe, go, openApp, pushLive } from './helpers';
import { composer, open, store } from './ui11-helpers';

const GB = 1024 ** 3;
const toggle = (page: Page, side: 'list' | 'inspector') => page.locator(`[data-toggle="${side}"]`);
const chat = (page: Page) => page.locator('[data-chat]');

// Hebrew words by their codes, so the tests read the same in every editor.
const MODEL = '\u05de\u05d5\u05d3\u05dc';
const SIZE = '\u05d2\u05d5\u05d3\u05dc';

// Stops the way of a part at a moment, so the tests do not depend on the speed of the computer.
async function holdAt(part: Locator, milliseconds: number): Promise<number> {
	return part.evaluate((element, at) => {
		for (const animation of element.getAnimations()) {
			animation.pause();
			animation.currentTime = at;
		}
		return element.getBoundingClientRect().x;
	}, milliseconds);
}

const running = (part: Locator) => part.evaluate((element) => element.getAnimations().length);

test.describe('with motion', () => {
	test.use({ contextOptions: { reducedMotion: 'no-preference' } });

	for (const locale of ['he', 'en'] as const) {
		test(`a second press in the middle turns a panel around from its place and with its speed, ${locale}`, async ({ page }) => {
			await open(page, { locale });
			const list = page.locator('.conv-list');
			await expect.poll(() => running(list)).toBe(0);
			const home = (await list.boundingBox())!;
			const out = locale === 'he' ? 1 : -1;

			// It leaves: at 80 ms it is on its way out.
			await toggle(page, 'list').click();
			await expect(chat(page)).toHaveClass(/list-closed/);
			const before = await holdAt(list, 72);
			const middle = await holdAt(list, 80);
			expect(out * (middle - home.x)).toBeGreaterThan(20);
			expect(out * (middle - home.x)).toBeLessThan(home.width - 20);
			const speed = (middle - before) / 8;

			// The second press: the same place, and 8 ms later it still goes out, at about the same speed.
			await toggle(page, 'list').click();
			await expect(chat(page)).not.toHaveClass(/list-closed/);
			expect(Math.abs((await holdAt(list, 0)) - middle)).toBeLessThan(1);
			const next = await holdAt(list, 8.33);
			expect(out * (next - middle)).toBeGreaterThan(0);
			expect(Math.abs((next - middle) / 8.33 / speed)).toBeGreaterThan(0.6);
			// Then it comes back, and stays in its place.
			await list.evaluate((element) => element.getAnimations().forEach((animation) => animation.play()));
			await expect.poll(() => running(list)).toBe(0);
			expect((await list.boundingBox())!.x).toBeCloseTo(home.x, 0);
		});
	}

	test('ten fast presses end where the last one says, and leave nothing behind', async ({ page }) => {
		await open(page);
		await go(page, `chat/${await store(page, 'presses', ['a', 'b'])}`);
		await expect(page.locator('.msg-ai')).toBeVisible();
		const inspector = page.locator('.inspector');
		const text = page.locator('.msgs-inner');
		await expect.poll(() => running(text)).toBe(0);
		const home = (await text.boundingBox())!;
		for (let press = 0; press < 5; press++) {
			await toggle(page, 'inspector').click();
			await toggle(page, 'list').click();
		}
		await expect(chat(page)).toHaveClass(/insp-closed/);
		await expect(chat(page)).toHaveClass(/list-closed/);
		await expect(inspector).toBeHidden();
		await expect(page.locator('.conv-list')).toBeHidden();
		await toggle(page, 'inspector').click();
		await toggle(page, 'list').click();
		for (const part of [inspector, text, page.locator('.conv-list')]) await expect.poll(() => running(part)).toBe(0);
		await expect(page.locator('[data-moving]')).toHaveCount(0);
		const now = (await text.boundingBox())!;
		expect(now.x).toBeCloseTo(home.x, 0);
		expect(now.width).toBeCloseTo(home.width, 0);
	});

	test('a closed panel is out of the reach of the keyboard and of a screen reader', async ({ page }) => {
		await open(page);
		const list = page.locator('.conv-list');
		await toggle(page, 'list').click();
		await expect(list).toBeHidden();
		expect(await list.evaluate((element: HTMLElement) => element.inert)).toBe(true);
		await toggle(page, 'inspector').click();
		await expect(page.locator('.inspector')).toBeHidden();
		for (let press = 0; press < 25; press++) {
			await page.keyboard.press('Tab');
			expect(await page.evaluate(() => document.activeElement?.closest('.conv-list, .inspector') === null)).toBe(true);
		}
		// The tip of the button that has the focus now would fade in while the colors are checked.
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await expect(page.locator('.tip:popover-open')).toHaveCount(0);
		expect(await axe(page)).toEqual([]);
	});

	test('an artifact slides over the settings, which stay in their place and are there when it closes', async ({ page }) => {
		await open(page);
		await go(page, `chat/${await store(page, 'page', ['a page', '```html\n<!doctype html><html><head><title>Shop</title></head><body><p>one</p></body></html>\n```'])}`);
		const inspector = page.locator('.inspector');
		await expect(inspector).toBeVisible();
		await page.locator('[data-beside]').first().click();
		const panel = page.locator('.side-panel');
		await expect(panel).toBeVisible();
		await expect.poll(() => running(panel)).toBe(0);
		const edge = await page.evaluate(() => [document.querySelector('.side-panel')!.getBoundingClientRect().left, document.querySelector('.chat')!.getBoundingClientRect().left]);
		expect(edge[0]).toBeCloseTo(edge[1]!, 0);
		await page.keyboard.press('Escape');
		await expect(panel).toHaveCount(0);
		await expect(inspector).toBeVisible();
	});

	test('the thumb of the slider is in the same place after the same time at 60 and at 144 frames a second', async ({ page }) => {
		// The page gets its frames from the test.
		await page.addInitScript(() => {
			const own = window.requestAnimationFrame.bind(window);
			const waiting = new Map<number, FrameRequestCallback>();
			let next = 1e6;
			let clock = 0;
			const hand = { on: false, frame: (milliseconds: number) => {
				clock ||= performance.now();
				clock += milliseconds;
				const due = [...waiting.values()];
				waiting.clear();
				due.forEach((run) => run(clock));
			} };
			window.requestAnimationFrame = (run) => (hand.on ? (waiting.set(++next, run), next) : own(run));
			const cancel = window.cancelAnimationFrame.bind(window);
			window.cancelAnimationFrame = (id) => (waiting.delete(id) ? undefined : cancel(id));
			(window as unknown as { hand: typeof hand }).hand = hand;
		});
		await openApp(page, 'gallery', { level: 'advanced' });
		const slide = page.locator('#motion .level .slide');
		await slide.scrollIntoViewIfNeeded();
		const ways = await slide.evaluate(async (element) => {
			const hand = (window as unknown as { hand: { on: boolean; frame: (milliseconds: number) => void } }).hand;
			const input = element.closest('.level')!.querySelector<HTMLInputElement>('input[type="range"]')!;
			const thumb = element.querySelector('.thumb')!;
			const place = async () => (await Promise.resolve(), await new Promise((next) => setTimeout(next, 0)), thumb.getBoundingClientRect().x);
			const press = async (key: string) => {
				input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
				await new Promise((next) => setTimeout(next, 0));
			};
			const way = async (rate: number) => {
				await press('Home');
				for (let step = 0; step < 60; step++) hand.frame(1000 / 60);
				const from = await place();
				await press('End');
				// The first frame moves as much as a frame of a 120 Hz screen on every screen, and then the clock decides.
				hand.frame(1);
				const seen: number[] = [];
				for (const until of [50, 100, 150, 200]) {
					const steps = Math.round((50 * rate) / 1000);
					for (let step = 0; step < steps; step++) hand.frame(50 / steps);
					void until;
					seen.push((await place()) - from);
				}
				for (let step = 0; step < 60; step++) hand.frame(1000 / 60);
				return [...seen, (await place()) - from];
			};
			hand.on = true;
			const ways = [await way(60), await way(144)];
			hand.on = false;
			return ways;
		});
		expect(Math.abs(ways[0]!.at(-1)!)).toBeGreaterThan(100);
		ways[0]!.forEach((at, index) => expect(Math.abs(at - ways[1]![index]!)).toBeLessThan(0.6));
	});

	test('the gallery page of the springs: a ball that plays, two numbers that change the whole window, and the way back', async ({ page }) => {
		await openApp(page, 'gallery', { level: 'advanced', locale: 'en' });
		const card = page.locator('[data-spring="snappy"]');
		const ball = card.locator('.lane i');
		await expect(card.locator('[data-result]')).toHaveText('Time: 0.38 s. Over the target: 0.3%');
		const at = async () => (await ball.boundingBox())!.x;
		const rest = await at();
		await card.getByRole('button', { name: 'Play' }).click();
		await expect.poll(async () => (await at()) - rest).toBeGreaterThan(100);

		const token = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--m-snappy'));
		const original = await token();
		const back = card.getByRole('button', { name: 'Back to the original value' });
		await expect(back).toBeDisabled();
		await card.getByRole('slider', { name: 'Stiffness' }).fill('120');
		await expect.poll(token).not.toBe(original);
		await back.click();
		await expect.poll(token).toBe(original);
		await expect(card.getByRole('slider', { name: 'Stiffness' })).toHaveValue('420');

		// A ball that is thrown flies on to the other side.
		const lane = (await card.locator('.lane').boundingBox())!;
		await expect.poll(async () => Math.round((await at()) - lane.x)).toBeGreaterThan(lane.width - 40);
		await page.mouse.move(lane.x + lane.width - 20, lane.y + 20);
		await page.mouse.down();
		await page.mouse.move(lane.x + 20, lane.y + 20, { steps: 8 });
		await page.mouse.up();
		await expect.poll(async () => Math.round((await at()) - lane.x)).toBeLessThan(3);
	});
});

test.describe('with less motion', () => {
	for (const way of ['Windows', 'the app'] as const) {
		test.describe(`the choice of ${way}`, () => {
			test.use({ contextOptions: { reducedMotion: way === 'Windows' ? 'reduce' : 'no-preference' } });

			test('a panel fades for a tenth of a second and nothing slides', async ({ page }) => {
				await open(page);
				if (way === 'the app') {
					await page.request.post('/api/ui-preferences', { data: { values: { appearance: { reduceMotion: true } } } });
					await expect(page.locator('html')).toHaveClass(/reduce-motion/);
				}
				await go(page, `chat/${await store(page, 'still', ['a', 'b'])}`);
				await expect(page.locator('.msg-ai')).toBeVisible();
				// The new chat that was there fades out, and the send button gets the icon of this model (wave UI-15).
				await expect.poll(() => page.evaluate(() => document.querySelector('.chat')!.getAnimations({ subtree: true }).length)).toBe(0);
				const press = () =>
					page.evaluate(async () => {
						document.querySelector<HTMLElement>('[data-toggle="inspector"]')!.click();
						await Promise.resolve();
						await new Promise((next) => setTimeout(next, 0));
						return document
							.querySelector('.chat')!
							.getAnimations({ subtree: true })
							.map((animation) => {
								const effect = animation.effect as KeyframeEffect;
								const places = new Set(effect.getKeyframes().map((frame) => frame.transform));
								return { part: effect.target!.classList[0], duration: effect.getTiming().duration, moves: places.size > 1, from: effect.getKeyframes()[0]!.opacity, to: effect.getKeyframes().at(-1)!.opacity };
							});
					});
				expect(await press()).toEqual([{ part: 'inspector', duration: 100, moves: false, from: '1', to: '0' }]);
				await expect(page.locator('.inspector')).toBeHidden();
				expect(await press()).toEqual([{ part: 'inspector', duration: 100, moves: false, from: '0', to: '1' }]);
				await expect(page.locator('.inspector')).toBeVisible();
			});
		});
	}
});

test('the settings of the conversation start closed, and open as the user left them', async ({ page }) => {
	await openApp(page, 'chat', { inspector: null });
	await expect(page.locator('.conv-list')).toBeVisible();
	await expect(page.locator('.inspector')).toBeHidden();
	await page.keyboard.press('Control+BracketRight');
	await expect(page.locator('.inspector')).toBeVisible();
	await page.reload();
	await expect(page.locator('.inspector')).toBeVisible();
	// In a small window they lie over the conversation: they start closed there, and a press there changes nothing for a wide one.
	await page.setViewportSize({ width: 1100, height: 800 });
	await expect(page.locator('.inspector')).toBeHidden();
	await toggle(page, 'inspector').click();
	await expect(page.locator('.inspector')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(page.locator('.inspector')).toBeHidden();
	await page.reload();
	await page.setViewportSize({ width: 1400, height: 900 });
	await expect(page.locator('.inspector')).toBeVisible();
	await toggle(page, 'inspector').click();
	await page.reload();
	await expect(composer(page)).toBeVisible();
	await expect(page.locator('.inspector')).toBeHidden();
});

for (const locale of ['he', 'en'] as const) {
	test(`a Hebrew table starts at the right and an English one at the left, in the ${locale} window`, async ({ page }) => {
		await open(page, { locale });
		const tables = `| ${MODEL} | ${SIZE} |\n| --- | --- |\n| Qwen3 30B | 17 |\n\n| Model | Size |\n| --- | --- |\n| Qwen3 30B | 17 |\n\n> ${MODEL} ${SIZE}`;
		await go(page, `chat/${await store(page, 'tables', ['a', tables])}`);
		const cells = async (index: number) =>
			page.locator('.msg-ai .md table').nth(index).evaluate((table) => {
				const [first, second, name, number] = [...table.querySelectorAll('th, td')];
				const word = (cell: Element) => {
					const range = document.createRange();
					range.selectNodeContents(cell);
					return range.getBoundingClientRect();
				};
				const box = number!.getBoundingClientRect();
				return { firstIsRight: first!.getBoundingClientRect().left > second!.getBoundingClientRect().left, numberIsRight: box.right - word(number!).right < word(number!).left - box.left, nameIsRight: Math.abs(name!.getBoundingClientRect().right - word(name!).right) < 14 };
			});
		await expect(page.locator('.msg-ai .md table')).toHaveCount(2);
		// A number and an English name in a Hebrew table stand under the title of their column too.
		expect(await cells(0)).toEqual({ firstIsRight: true, numberIsRight: true, nameIsRight: true });
		expect(await cells(1)).toMatchObject({ firstIsRight: false, numberIsRight: false });
		await expect(page.locator('.msg-ai .md blockquote')).toHaveCSS('direction', 'rtl');
	});
}

test('the numbers of the engine strip keep their places while a model loads, waits and writes', async ({ page }) => {
	await openApp(page, 'chat', { level: 'advanced' });
	const strip = page.locator('.engine-strip');
	const places = () =>
		strip.evaluate((element) => [...element.querySelectorAll<HTMLElement>('.slots [data-strip]')].map((slot) => [slot.dataset.strip, Math.round(slot.getBoundingClientRect().x), Math.round(slot.getBoundingClientRect().width)]));
	const first = await places();
	expect(first.map(([name]) => name)).toEqual(['tier', 'speed', 'drive', 'memory']);
	const widths = (rows: typeof first) => rows.slice(1).map(([, , width]) => width);
	let beside: typeof first | undefined;
	const model = (value: string, extra = {}) => ({ models: { data: [{ id: 'qwen3-30b-a3b', status: { value }, ...extra }], stale: false } });
	const metrics = (speed: number | undefined, drive: number, generating: boolean) => ({
		metrics: { models: { 'qwen3-30b-a3b': { generating, tokens_per_second: speed, drive_bytes_per_second: drive, engine: true, paging: { enabled: true, process_rss_bytes: 8 * GB } } }, memory: { total_bytes: 16 * GB, available_bytes: 0.8 * GB } }
	});
	const states: [string, Record<string, unknown>][] = [
		['loading', { metrics: { models: {}, memory: { total_bytes: 16 * GB, available_bytes: 0.8 * GB } }, ...model('loading') }],
		['loaded', { ...model('loaded'), ...metrics(3, 0, false) }],
		['generating', { ...model('loaded'), ...metrics(128.4, 812 * 2 ** 20, true) }],
		['generating', { ...model('loaded'), ...metrics(2.7, 3 * 2 ** 20, true) }],
		['idle', model('unloaded')]
	];
	for (const [state, topics] of states) {
		await pushLive(page, topics);
		await expect(strip).toHaveAttribute('data-state', state);
		const now = await places();
		expect(widths(now), state).toEqual(widths(first));
		// They stand beside the model, so its name and its division move them once, and nothing else does until it leaves.
		if (state === 'idle') expect(now, state).toEqual(first);
		else expect(now, state).toEqual((beside ??= now));
	}
});

for (const locale of ['he', 'en'] as const) {
	test(`the numbers of the engine strip stand beside the model, and the version at the far end, ${locale}`, async ({ page }) => {
		await openApp(page, 'chat', { locale, level: 'advanced', live: { models: { data: [{ id: 'qwen3-30b-a3b', status: { value: 'loaded' } }], stale: false } } });
		const strip = page.locator('.engine-strip');
		await expect(strip).toHaveAttribute('data-state', 'loaded');
		await expect(strip.locator('a.version')).toBeVisible();
		const gaps = await strip.evaluate((element, rtl) => {
			const box = (name: string) => element.querySelector(`[data-strip="${name}"]`)!.getBoundingClientRect();
			const [state, tier, memory, version, whole] = [box('state'), box('tier'), box('memory'), box('version'), element.getBoundingClientRect()];
			const between = (first: DOMRect, second: DOMRect) => Math.round(rtl ? first.left - second.right : second.left - first.right);
			return { model: between(state, tier), rest: between(memory, version), end: Math.round(rtl ? version.left - whole.left : whole.right - version.right) };
		}, locale === 'he');
		expect(gaps.model).toBe(0);
		expect(gaps.rest).toBeGreaterThan(100);
		expect(gaps.end).toBeLessThanOrEqual(8);
	});
}

test('text does not move to the side when a conversation gets long enough to scroll', async ({ page }) => {
	await open(page);
	const short = await store(page, 'short', ['a', 'b']);
	const long = await store(page, 'long', ['a', Array.from({ length: 80 }, (_, index) => `line ${index}`).join('\n\n')]);
	const column = async (id: string) => {
		await go(page, `chat/${id}`);
		await expect(page.locator('.chat-title')).toHaveText(id === short ? 'short' : 'long');
		await expect(page.locator('.msg-ai .md p').first()).toBeVisible();
		const { x, width } = (await page.locator('.msgs-inner').boundingBox())!;
		return { x, width, scrolls: await page.locator('.msgs').evaluate((element) => element.scrollHeight > element.clientHeight + 10) };
	};
	const [one, two] = [await column(short), await column(long)];
	expect([one.scrolls, two.scrolls]).toEqual([false, true]);
	expect([two.x, two.width]).toEqual([one.x, one.width]);
});
