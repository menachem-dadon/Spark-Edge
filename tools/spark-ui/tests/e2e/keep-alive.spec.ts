// The chat stays alive behind the other screens: the way back builds nothing, and nothing of it runs or answers there.
import { expect, test, type Page } from '@playwright/test';
import { go, said } from './helpers';
import { composer, open, script, store } from './ui11-helpers';

const rail = (page: Page, area: string) => page.locator(`.rail [data-area="${area}"]`);
const paragraphs = Array.from({ length: 24 }, (_, index) => (index % 2 ? `Answer ${index}\n\n${'A line of an answer that takes some room. '.repeat(20)}` : `Question ${index}`));
const mark = (page: Page) => page.evaluate(() => void ((document.querySelector('[data-chat]') as unknown as { mark: number }).mark = 7));
const marked = (page: Page) => page.evaluate(() => (document.querySelector('[data-chat]') as unknown as { mark?: number } | null)?.mark);
const top = (page: Page) => page.locator('.msgs').evaluate((node) => node.scrollTop);

async function conversation(page: Page): Promise<string> {
	await open(page, { level: 'advanced' });
	const id = await store(page, 'A long one', paragraphs);
	await go(page, `chat/${id}`);
	await expect(page.locator('[data-message]').last()).toBeVisible();
	await page.waitForTimeout(500);
	return id;
}

test('the way back finds the same screen: the place, the text in the box and the focus', async ({ page }) => {
	await conversation(page);
	await page.locator('.msgs').hover();
	await page.mouse.wheel(0, -900);
	await page.waitForTimeout(200);
	const at = await top(page);
	await composer(page).fill('half a sentence');
	await mark(page);
	await rail(page, 'models').click();
	await expect(page.locator('.mrow').first()).toBeVisible();
	await page.waitForTimeout(500);
	await rail(page, 'chat').click();
	await expect(composer(page)).toBeFocused();
	expect(await marked(page)).toBe(7);
	expect(Math.abs((await top(page)) - at)).toBeLessThan(2);
	await expect(composer(page)).toHaveValue('half a sentence');
	await expect(page).toHaveTitle(/A long one/);
});

test('behind another screen nothing of the chat is reached, and its keys do nothing', async ({ page }) => {
	await conversation(page);
	await rail(page, 'models').click();
	await expect(page.locator('.mrow').first()).toBeVisible();
	await expect(page.locator('main').getByRole('textbox', { name: /הודעה/ })).toHaveCount(0);
	await expect(page.locator('.keep')).toContainClass('away');
	expect(await composer(page).evaluate((node) => node.checkVisibility())).toBe(false);
	await expect(page).not.toHaveTitle(/A long one/);
	// The other screen gets the clicks everywhere.
	const covered = await page.evaluate(() => [0.2, 0.5, 0.8].flatMap((x) => [0.2, 0.5, 0.8].map((y) => document.elementFromPoint(innerWidth * x, innerHeight * y)?.closest('.keep'))).filter(Boolean).length);
	expect(covered).toBe(0);
	const inside = () => page.evaluate(() => document.querySelector('.keep')!.contains(document.activeElement));
	await page.locator('body').click({ position: { x: 700, y: 12 } });
	for (let step = 0; step < 45; step++) {
		await page.keyboard.press('Tab');
		expect(await inside()).toBe(false);
	}
	await page.evaluate(() => (document.activeElement as HTMLElement).blur());
	await page.keyboard.press('x');
	await page.keyboard.press('Control+l');
	expect(await inside()).toBe(false);
	await expect(composer(page)).toHaveValue('');
	const panel = () => page.locator('[data-toggle="inspector"]').getAttribute('aria-expanded');
	const was = await panel();
	await page.keyboard.press('Control+BracketRight');
	expect(await panel()).toBe(was);
});

test('an answer goes on behind another screen without touching the page, and is whole on the way back', async ({ page }) => {
	await open(page, { level: 'advanced' });
	const reply = Array.from({ length: 200 }, (_, index) => `word${index}`).join(' ');
	await script(page, { delayMs: 20, chunk: 8, reply });
	await composer(page).fill('Write a lot');
	await composer(page).press('Enter');
	await expect(page.locator('.msg-ai').last()).toContainText('word5');
	await rail(page, 'models').click();
	await expect(page.locator('.mrow').first()).toBeVisible();
	await page.waitForTimeout(600);
	const changes = await page.evaluate(async () => {
		const seen: string[] = [];
		const watch = new MutationObserver((list) => list.forEach((item) => seen.push(`${item.type} ${(item.target as Element).className ?? item.target.parentElement?.className}`)));
		watch.observe(document.querySelector('.keep')!, { subtree: true, childList: true, characterData: true, attributes: true });
		let frames = 0;
		const ask = window.requestAnimationFrame;
		window.requestAnimationFrame = (run) => ((frames += 1), ask(run));
		await new Promise((next) => setTimeout(next, 1200));
		window.requestAnimationFrame = ask;
		watch.disconnect();
		return { seen, frames };
	});
	expect(changes.seen).toEqual([]);
	expect(changes.frames).toBeLessThan(4);
	await rail(page, 'chat').click();
	await expect(page.locator('.keep')).not.toContainClass('away');
	// More than a second of the answer came meanwhile, and it shows at once.
	const words = await page.locator('.msg-ai .md').last().evaluate((node) => node.textContent.split(' ').length);
	expect(words).toBeGreaterThan(50);
	await expect(page.locator('.msg-ai').last()).toContainText('word199', { timeout: 15_000 });
	// The reader was at the end and is there again.
	await expect.poll(() => page.locator('.msgs').evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight)).toBeLessThan(3);
	await expect(page.locator('.msg-ai')).toHaveCount(1);
});

test('a menu of the chat closes with the screen, and does not come back with it', async ({ page }) => {
	await conversation(page);
	await page.locator('.conv-row').first().hover();
	await page.locator('.conv-row').first().getByRole('button').click();
	await expect(page.getByRole('menu')).toBeVisible();
	await page.keyboard.press('Alt+2');
	await expect(page.locator('.mrow').first()).toBeVisible();
	await expect(page.getByRole('menu')).toHaveCount(0);
	await page.keyboard.press('Alt+1');
	await expect(composer(page)).toBeFocused();
	await expect(page.locator('[data-menu-content]')).toHaveCount(0);
});

test('another conversation that opens from outside shows, and the deleted one of before does not', async ({ page }) => {
	const first = await conversation(page);
	const second = await store(page, 'The second', ['Hello', 'The answer of the second']);
	await rail(page, 'models').click();
	await expect(page.locator('.mrow').first()).toBeVisible();
	await page.waitForTimeout(400);
	await go(page, `chat/${second}`);
	await expect(page.locator('[data-message]').last()).toContainText('The answer of the second');
	await expect(page.locator('.conv[aria-current="true"]')).toHaveAttribute('data-conv', second);
	await rail(page, 'models').click();
	await expect(page.locator('.mrow').first()).toBeVisible();
	await page.request.delete(`/api/conversations/${second}`);
	await expect(rail(page, 'chat')).toHaveAttribute('href', '#/chat');
	await rail(page, 'chat').click();
	await expect(composer(page)).toBeFocused();
	await expect(page.locator('[data-message]')).toHaveCount(0);
	await expect(page.locator(`[data-conv="${second}"]`)).toHaveCount(0);
	await expect(page.locator(`[data-conv="${first}"]`)).toBeVisible();
	await expect(said(page)).not.toContainText('undefined');
});

// The pictures after a press: whether the new screen shows, and whether its rows do.
async function pictures(page: Page, area: string): Promise<{ frame: boolean; rows: boolean }[]> {
	await page.evaluate(() => {
		const seen: { frame: boolean; rows: boolean }[] = [];
		(window as unknown as { seen: typeof seen }).seen = seen;
		const shows = (selector: string) => [...document.querySelectorAll(selector)].some((node) => node.checkVisibility());
		const look = () => {
			seen.push({ frame: shows('main .page h1'), rows: shows('main .mrow') });
			if (!seen.at(-1)!.rows && seen.length < 200) requestAnimationFrame(look);
		};
		addEventListener('click', () => requestAnimationFrame(look), { once: true, capture: true });
	});
	await rail(page, area).click();
	await expect(page.locator('.mrow').first()).toBeVisible();
	return page.evaluate(() => (window as unknown as { seen: { frame: boolean; rows: boolean }[] }).seen);
}

test('the frame of a screen comes first when it is built for the first time, and later all of it comes at once', async ({ page }) => {
	await conversation(page);
	const first = await pictures(page, 'models');
	expect(first.some((picture) => picture.frame && !picture.rows)).toBe(true);
	await rail(page, 'chat').click();
	await expect(composer(page)).toBeVisible();
	const second = await pictures(page, 'models');
	expect(second.some((picture) => picture.frame && !picture.rows)).toBe(false);
});
