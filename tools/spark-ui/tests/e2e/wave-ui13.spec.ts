// Wave UI-13: the notes after wave UI-12.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { axe, go, openApp, said } from './helpers';
import { ask, composer, loaded, note, open, row, script, store, toast } from './ui11-helpers';

// Turns the wheel over the middle of an element, and says how far the area moved.
async function wheelOver(page: Page, area: Locator, target: Locator): Promise<number> {
	await target.evaluate((element) => element.scrollIntoView({ block: 'center' }));
	// Rows that arrive late move the target.
	await expect.poll(async () => { const at = (await target.boundingBox())!.y; await page.waitForTimeout(60); return (await target.boundingBox())!.y - at; }).toBe(0);
	const box = (await target.boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	const before = await area.evaluate((element) => element.scrollTop);
	const down = await area.evaluate((element) => element.scrollTop + element.clientHeight < element.scrollHeight - 40);
	// A busy computer can lose a turn that comes right after the pointer moved. A part that holds the wheel loses all three.
	for (let turn = 0; turn < 3; turn++) {
		await page.mouse.wheel(0, down ? 60 : -60);
		const moved = await expect.poll(() => area.evaluate((element) => element.scrollTop), { timeout: 1500 }).not.toBe(before).then(() => true, () => false);
		if (moved) break;
	}
	return Math.abs((await area.evaluate((element) => element.scrollTop)) - before);
}

// One element of every kind in the area: the leaves of the page, told apart by tag and class.
async function kinds(area: Locator): Promise<number> {
	return area.evaluate((root) => {
		const seen = new Set<string>();
		let count = 0;
		for (const element of root.querySelectorAll<HTMLElement>('*')) {
			element.removeAttribute('data-kind');
			const box = element.getBoundingClientRect();
			if (element.closest('svg') !== null && element.tagName !== 'svg') continue;
			if (!element.checkVisibility() || box.width < 8 || box.height < 8 || box.height > root.clientHeight) continue;
			const kind = `${element.tagName}.${element.classList[0] ?? ''}`;
			if (seen.has(kind)) continue;
			seen.add(kind);
			element.dataset.kind = String(count++);
		}
		return count;
	});
}

// The area that scrolls a part of the page.
async function areaOf(part: Locator): Promise<Locator> {
	await part.evaluate((element) => {
		document.querySelector('[data-area-under-test]')?.removeAttribute('data-area-under-test');
		let at = element.parentElement;
		while (at && !(/(auto|scroll)/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight + 60)) at = at.parentElement;
		at?.setAttribute('data-area-under-test', '');
	});
	return part.page().locator('[data-area-under-test]');
}

async function scrollsEverywhere(page: Page, part: Locator): Promise<void> {
	const area = await areaOf(part);
	const count = await kinds(area);
	expect(count).toBeGreaterThan(2);
	const stuck: string[] = [];
	for (let index = 0; index < count; index++) {
		const target = area.locator(`[data-kind="${index}"]`);
		if ((await wheelOver(page, area, target)) === 0) stuck.push(await target.evaluate((element) => `${element.tagName}.${element.className}`));
	}
	expect(stuck).toEqual([]);
}

test.describe('the wheel moves a list over every part of its rows', () => {
	test('the conversations', async ({ page }) => {
		await open(page);
		await Promise.all(Array.from({ length: 30 }, (_, index) => store(page, `A long name of a conversation that is cut at its end, number ${index}`, ['a', 'b'])));
		await page.reload();
		await expect(page.locator('.conv-row').nth(20)).toBeAttached();
		await scrollsEverywhere(page, page.locator('.conv-row').first());
	});

	test('the models and the settings', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 420 });
		await openApp(page, 'models', { live: loaded, level: 'developer' });
		await expect(page.locator('.mrow').first()).toBeVisible();
		await scrollsEverywhere(page, page.locator('.mrow').first());
		await go(page, 'settings/chat');
		await expect(page.locator('.spanel .srow').first()).toBeVisible();
		await scrollsEverywhere(page, page.locator('.spanel .srow').first());
	});
});

test.describe('the note of a compacted conversation', () => {
	for (const locale of ['he', 'en'] as const) {
		test(`it is one line until it is opened, ${locale}`, async ({ page }) => {
			await open(page, { locale });
			const text = 'word '.repeat(1500);
			const id = await store(page, 'long', [text, text, 'last question', 'last answer']);
			await script(page, { summary: '## Goal\n\nWrite a book.' });
			await go(page, `chat/${id}`);
			await expect(page.locator('.msg-ai').last()).toBeVisible();
			await row(page, 'long').hover();
			await row(page, 'long').locator('.more').click();
			await page.getByRole('menuitem', { name: locale === 'he' ? '\u05d3\u05d7\u05d9\u05e1\u05ea \u05d4\u05e9\u05d9\u05d7\u05d4' : /compact/i }).click();
			const head = note(page).locator('.head');
			await expect(head).toHaveAttribute('aria-expanded', 'false');
			await expect(toast(page)).toHaveCount(0);
			await expect(said(page)).toContainText(/\d/);
			await expect(note(page).locator('.more')).toBeHidden();
			expect((await note(page).boundingBox())!.height).toBeLessThan(48);
			// The number before is where the reading starts.
			const [before, after] = await Promise.all([head.locator('bdi').first().boundingBox(), head.locator('bdi').last().boundingBox()]);
			expect(before!.x > after!.x).toBe(locale === 'he');
			await head.click();
			await expect(note(page).locator('.compact-sum')).toContainText('Write a book.');
			await expect(note(page).getByRole('button')).toHaveCount(3);
			await head.click();
			await expect(note(page).locator('.more')).toBeHidden();
		});
	}

	test('an older one without numbers has only the words', async ({ page }) => {
		await open(page);
		const id = await store(page, 'old', ['a', 'b']);
		await page.request.post('/api/conversations', { data: {} }).catch(() => undefined);
		const { conversations } = (await (await page.request.get('/api/test/chat')).json()) as { conversations: { id: string; messages: Record<string, unknown>[] }[] };
		const messages = conversations.find((item) => item.id === id)!.messages.map((message, index) => (index === 1 ? { ...message, compact: { summary: 'S', model: 'qwen3-30b-a3b', created_at: 1, seen: 'm1' } } : message));
		const other = await page.request.post('/api/conversations', { data: { name: 'older', model: 'qwen3-30b-a3b', settings: {}, messages, current: 'm1' } });
		await go(page, `chat/${((await other.json()) as { id: string }).id}`);
		await expect(note(page).locator('.head')).toBeVisible();
		await expect(note(page).locator('.tokens')).toHaveCount(0);
	});
});

test('the settings of the conversation have no close button, and their button in the head closes them', async ({ page }) => {
	await open(page);
	await expect(page.locator('.inspector')).toBeVisible();
	await expect(page.locator('.insp-head button')).toHaveCount(0);
	await page.locator('[data-toggle="inspector"]').click();
	await expect(page.locator('.chat')).toHaveClass(/insp-closed/);
	await page.keyboard.press('Control+]');
	await expect(page.locator('.chat')).not.toHaveClass(/insp-closed/);
});

test('the signs of a model keep their size at every width', async ({ page }) => {
	for (const width of [1100, 1400, 900]) {
		await page.setViewportSize({ width, height: 800 });
		await openApp(page, 'models', { live: loaded, level: 'developer' });
		await expect(page.locator('.mrow').first()).toBeVisible();
		expect(await page.locator('.mrow .cap').evaluateAll((items) => items.filter((item) => Math.round(item.getBoundingClientRect().width) !== 28).length)).toBe(0);
		const over = await page.locator('.mrow').evaluateAll((rows) => rows.filter((row) => row.scrollWidth > row.clientWidth + 1 || [...row.children].some((part) => part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).display !== 'inline')).length);
		expect(over, String(width)).toBe(0);
	}
});

for (const locale of ['he', 'en'] as const) {
	test(`the picture and the name of a model stay where they are while it loads, ${locale}`, async ({ page }) => {
		await open(page, { locale });
		const chip = page.locator('.model-chip');
		const picture = () => chip.locator('.face').evaluate((face) => face.getBoundingClientRect().left - face.closest('.model-chip')!.getBoundingClientRect().left);
		const name = () => chip.locator('bdi').evaluate((text) => text.getBoundingClientRect().left);
		await page.request.post('/api/test/live', { data: { models: { data: [{ id: 'qwen3-30b-a3b', status: { value: 'loaded' } }], stale: false } } });
		await expect(chip).toContainText('Qwen3 30B A3B');
		const at = [await picture(), await name()];
		await page.request.post('/api/test/live', { data: { models: { data: [{ id: 'qwen3-30b-a3b', status: { value: 'loading' } }], stale: false } } });
		await expect(chip).toContainText('0%');
		expect([await picture(), await name()]).toEqual(at);
	});
}

test('the share of the cache says its numbers', async ({ page }) => {
	await openApp(page, 'chat', { live: loaded, level: 'advanced' });
	await ask(page, 'hello');
	const part = page.locator('.engine-card .ec').filter({ hasText: '%' }).first();
	await expect(part).toBeVisible();
	expect((await part.getAttribute('data-tip'))!.match(/\d+/g)!.length).toBeGreaterThanOrEqual(3);
	await expect(composer(page)).toBeFocused();
});

test('a copy button of code turns into a check mark, with no notice', async ({ page, context }) => {
	await context.grantPermissions(['clipboard-read', 'clipboard-write']);
	await open(page);
	await go(page, `chat/${await store(page, 'code', ['q', '```js\nlet a = 1;\n```'])}`);
	const button = page.locator('[data-copy]').first();
	const icon = () => button.locator('svg').innerHTML();
	const before = await icon();
	await button.click();
	await expect(button).toHaveClass(/copied/);
	expect(await icon()).not.toBe(before);
	await expect(toast(page)).toHaveCount(0);
	expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('let a = 1;');
	await expect(button).not.toHaveClass(/copied/, { timeout: 5000 });
	expect(await icon()).toBe(before);
});

const depthChip = (page: Page) => page.locator('.composer-row .chip');
// The panel of the settings has the same slider, so the tests look at the one of the message box.
const depth = (page: Page) => page.locator('.menu').getByRole('slider', { name: /^(\u05e2\u05d5\u05de\u05e7 \u05d7\u05e9\u05d9\u05d1\u05d4|Thinking depth)$/ });
const savedDepth = async (page: Page) => ((await (await page.request.get('/api/test/chat')).json()) as { conversations: { settings: Record<string, unknown> }[] }).conversations[0]?.settings.reasoning;

async function openDepth(page: Page) {
	await depthChip(page).click();
	await expect(depth(page)).toBeFocused();
	// The panel grows for a moment while it opens.
	await expect.poll(() => page.locator('.menu .slide').evaluate((element) => element.closest('.menu')!.getAnimations().length)).toBe(0);
	return page.locator('.menu .slide');
}

test.describe('the thinking slider', () => {
	for (const locale of ['he', 'en'] as const) {
		test(`a drag goes from level to level, and saves once when it ends, ${locale}`, async ({ page }) => {
			await open(page, { locale });
			await go(page, `chat/${await store(page, 'depth', ['a', 'b'])}`);
			await expect(page.locator('.msg-ai')).toBeVisible();
			const slide = await openDepth(page);
			const box = (await slide.boundingBox())!;
			const across = (part: number) => box.x + 16 + (locale === 'he' ? 1 - part : part) * (box.width - 32);
			const thumb = async () => {
				const at = (await slide.locator('.thumb').boundingBox())!;
				const part = (at.x + at.width / 2 - box.x - 16) / (box.width - 32);
				return locale === 'he' ? 1 - part : part;
			};
			let writes = 0;
			page.on('request', (request) => (writes += request.method() !== 'GET' && request.url().includes('/api/conversations') ? 1 : 0));
			// Nobody chose yet: no arrow, and the thumb stands at the default, "High".
			await expect(page.locator('.menu .level')).toHaveAttribute('data-level', 'high');
			await expect(page.locator('.menu .level .reset')).toHaveCount(0);
			expect(await thumb()).toBeCloseTo(0.75, 1);
			const height = (await page.locator('.menu').boundingBox())!.height;

			await page.mouse.move(across(0.05), box.y + box.height / 2);
			await page.mouse.down();
			await expect(page.locator('.menu .level')).toHaveAttribute('data-level', 'off');
			// Between two levels the thumb stands on the closer one, so it has nowhere to jump when it is let go. Nothing is saved yet.
			await page.mouse.move(across(0.36), box.y + box.height / 2, { steps: 6 });
			await expect(page.locator('.menu .level')).toHaveAttribute('data-level', 'low');
			await expect.poll(async () => Math.abs((await thumb()) - 0.25)).toBeLessThan(0.01);
			await page.mouse.move(across(0.8), box.y + box.height / 2, { steps: 6 });
			await expect(page.locator('.menu .level')).toHaveAttribute('data-level', 'high');
			expect(writes).toBe(0);
			await page.mouse.move(across(0.45), box.y + box.height / 2, { steps: 6 });
			await expect(page.locator('.menu .level')).toHaveAttribute('data-level', 'medium');
			await expect.poll(async () => Math.abs((await thumb()) - 0.5)).toBeLessThan(0.01);
			await page.mouse.up();
			await expect.poll(() => savedDepth(page)).toBe('medium');
			expect(Math.abs((await thumb()) - 0.5)).toBeLessThan(0.01);
			await page.waitForTimeout(300);
			expect(writes).toBe(1);
			expect(Math.abs((await page.locator('.menu').boundingBox())!.height - height)).toBeLessThan(1);
			await expect(depth(page)).toHaveAttribute('aria-valuetext', /2,048/);

			// The arrow goes back to the default, and leaves.
			await page.locator('.menu .level .reset').click();
			await expect(depth(page)).toHaveAttribute('aria-valuetext', /8,192/);
			await expect(page.locator('.menu .level .reset')).toHaveCount(0);
			await expect.poll(() => savedDepth(page)).toBeUndefined();
			await expect(depth(page)).toBeFocused();
		});
	}

	test('the keyboard moves one level at a time, the way the page reads', async ({ page }) => {
		await open(page);
		await openDepth(page);
		await depth(page).press('Home');
		await expect(page.locator('.menu .level')).toHaveAttribute('data-level', 'off');
		await depth(page).press('ArrowLeft');
		await expect(page.locator('.menu .level')).toHaveAttribute('data-level', 'low');
		await depth(page).press('ArrowUp');
		await expect(page.locator('.menu .level')).toHaveAttribute('data-level', 'medium');
		await depth(page).press('ArrowRight');
		await expect(page.locator('.menu .level')).toHaveAttribute('data-level', 'low');
		await depth(page).press('End');
		await expect(page.locator('.menu .level')).toHaveAttribute('data-level', 'max');
		expect(await axe(page)).toEqual([]);
		await page.keyboard.press('Escape');
		await expect(depth(page)).toHaveCount(0);
		await expect(composer(page)).toBeFocused();
	});

	test('a model with its own levels shows them, says where its default is, and warns about reading again', async ({ page }) => {
		await page.route('**/props?**', async (route) => {
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...(await response.json()), chat_template_caps: { supports_thinking: true, reasoning_effort_levels: ['minimal', 'low', 'medium', 'high', 'xhigh'], reasoning_effort_default: 'medium', reasoning_effort_changes_prefix: true } } });
		});
		await open(page, { locale: 'en' });
		await go(page, `chat/${await store(page, 'own levels', ['a', 'b'])}`);
		await expect(page.locator('.msg-ai')).toBeVisible();
		await openDepth(page);
		await expect(page.locator('.menu .level .dot')).toHaveCount(6);
		await expect(depth(page)).toHaveAttribute('aria-valuetext', /^Medium/);
		await expect(page.locator('.menu .notes p')).toHaveCount(2);
		await depth(page).press('End');
		await expect(depth(page)).toHaveAttribute('aria-valuetext', /^Very high/);
	});

	test('it fits a narrow window, and less motion moves at once', async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.setViewportSize({ width: 400, height: 380 });
		await open(page);
		const slide = await openDepth(page);
		const panel = (await page.locator('.menu').boundingBox())!;
		expect(panel.x).toBeGreaterThanOrEqual(0);
		expect(panel.x + panel.width).toBeLessThanOrEqual(400);
		expect(panel.y).toBeGreaterThanOrEqual(0);
		await depth(page).press('Home');
		const box = (await slide.boundingBox())!;
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
		const thumb = (await slide.locator('.thumb').boundingBox())!;
		expect(Math.abs(thumb.x + thumb.width - box.x - box.width)).toBeLessThan(1);
	});
});
