// The fixes of 29 December 2026, wave 3: the line of a folded thinking (the button itself, or a timeline under it), and the
// previews of pictures and videos. These tests run with less motion; the movement of the button has a test of its own at the end.
import { expect, test, type Page } from '@playwright/test';
import { axe, go } from './helpers';
import { composer, loaded, open, script, store } from './ui11-helpers';

const think = (page: Page) => page.locator('.msg-ai .think').last();
const line = (page: Page) => think(page).locator('.step').first();
const rail = (page: Page) => page.locator('.think-rail');
const width = async (page: Page) => (await think(page).boundingBox())!.width;

async function send(page: Page, text: string): Promise<void> {
	await composer(page).fill(text);
	await composer(page).press('Enter');
}
const set = (page: Page, chat: Record<string, unknown>) => page.request.post('/api/ui-preferences', { data: { values: { chat } } });

const about = 'The model writes a few sentences about it here. '.repeat(3);
const THINKING = ['**Analyze the User\'s Request:**', about, '**Choose the Color Palette:**', about, 'Now I\'ll write the code:', '```html\n<header class="top"><h1>Fresh flowers</h1></header>\n<p>One more line of the page</p>\n```', 'Petals drift sideways whenever somebody scrolls too fast, which looks odd and is hard to read.', about].join('\n\n');

// Every line that shows until the thinking ends, and how wide the button is with it.
async function watch(page: Page) {
	await page.evaluate(() => {
		const seen: { text: string; width: number }[] = [];
		(window as unknown as { seen: typeof seen }).seen = seen;
		const look = () => {
			const button = document.querySelector<HTMLElement>('.msg-ai .think.live');
			const text = button?.querySelector('.step')?.textContent;
			if (button && text && seen.at(-1)?.text !== text) seen.push({ text, width: button.offsetWidth });
			requestAnimationFrame(look);
		};
		look();
	});
	return () => page.evaluate(() => (window as unknown as { seen: { text: string; width: number }[] }).seen);
}

test.describe('the line of a thinking', () => {
	test('the button says in Hebrew what the model thinks about, only grows, and never shows code', async ({ page }) => {
		await open(page);
		const seen = await watch(page);
		await script(page, { reasoning: THINKING, reply: 'Done.', chunk: 6, delayMs: 45 });
		await send(page, 'Build a page');
		await expect(think(page)).toHaveAttribute('aria-expanded', 'false');
		await expect(page.locator('.think-body')).toBeHidden();
		await expect(line(page)).toHaveText('ניתוח בקשת המשתמש');
		await expect(think(page).locator('.time')).toHaveText(/^\d+ שנ'$/);
		expect(await axe(page)).toEqual([]);
		await expect(page.locator('.msg-ai .body')).toContainText('Done.', { timeout: 25_000 });
		const lines = await seen();
		console.log(lines);
		expect(lines.map(({ text }) => text)).toEqual(expect.arrayContaining(['ניתוח בקשת המשתמש', 'בחירת ערכת הצבעים']));
		for (const { text } of lines) expect(text).not.toMatch(/[<>]|Fresh|One more|which looks odd/);
		// The word alone, and then the lines.
		for (const [index, { width: now }] of lines.entries()) if (index > 1) expect(now).toBeGreaterThanOrEqual(lines[index - 1]!.width);
		// At the end it is the word and the time, as short as they are.
		await expect(line(page)).toHaveText('חשיבה');
		await expect(think(page).locator('.time')).toHaveText(/^· \d+ שניות$/);
		await expect(think(page)).toHaveAccessibleName(/^מהלך החשיבה · חשב \d+ שניות$/);
		expect(await width(page)).toBeLessThan(lines.at(-1)!.width);
		// The whole thinking stays in the words of the model.
		await think(page).click();
		await expect(page.locator('.think-body')).toContainText('Choose the Color Palette');
	});

	test('a line without a translation, and every line when the reader chose so, is the opening of the original', async ({ page }) => {
		await open(page);
		await script(page, { reasoning: `Petals drift sideways whenever somebody scrolls too fast, which looks odd and is hard to read.\n\n${about.repeat(2)}`, reply: 'Done.', chunk: 6, delayMs: 40 });
		await send(page, 'One');
		await expect(line(page)).toHaveText('Petals drift sideways whenever somebody scrolls too fast');
		await expect(page.locator('.msg-ai .body')).toContainText('Done.', { timeout: 15_000 });
		await go(page, 'settings/chat');
		const hebrew = page.getByRole('switch', { name: 'שורות החשיבה בעברית' });
		await expect(hebrew).toBeChecked();
		await hebrew.click();
		await expect(hebrew).not.toBeChecked();
		await go(page, 'chat');
		await script(page, { reasoning: `**Choose the Color Palette:**\n\n${about.repeat(2)}`, reply: 'Done.', chunk: 6, delayMs: 40 });
		await send(page, 'Two');
		await expect(line(page)).toHaveText('Choose the Color Palette');
	});

	test('the timeline shows the last lines under the button, and goes when the thinking ends', async ({ page }) => {
		await open(page);
		await go(page, 'settings/chat');
		const choice = page.getByRole('group', { name: 'איך להציג את החשיבה' });
		await expect(choice.getByRole('button', { name: 'שורה אחת' })).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByText('רואים על מה המודל חושב עכשיו.')).toBeVisible();
		await choice.getByRole('button', { name: 'ציר זמן' }).click();
		await expect(page.getByText('רואים את הצעדים האחרונים.')).toBeVisible();
		await go(page, 'chat');
		const steps = ['Check the memory', 'Compare the available options', 'Write the improved code', 'Plan the Page Structure'];
		await script(page, { reasoning: steps.map((step) => `**${step}**\n\n${about}`).join('\n\n'), reply: 'Done.', chunk: 6, delayMs: 75 });
		await send(page, 'Think');
		await expect(rail(page).locator('.step')).toHaveText(['בדיקת הזיכרון']);
		await expect(line(page)).toHaveText('חשיבה');
		await expect(rail(page).locator('.step')).toHaveCount(3, { timeout: 15_000 });
		await expect(rail(page).locator('.step').last()).toHaveText('כתיבת הקוד המשופר');
		expect((await rail(page).boundingBox())!.height).toBe(84);
		expect(await axe(page)).toEqual([]);
		// A press opens all of it in place of the last lines.
		await think(page).click();
		await expect(rail(page)).toBeHidden();
		await expect(page.locator('.think-body')).toBeVisible();
		await think(page).click();
		await expect(rail(page)).toBeVisible();
		await expect(page.locator('.msg-ai .body')).toContainText('Done.', { timeout: 25_000 });
		await expect(rail(page)).toBeHidden();
	});

	test('all of the thinking opens while it is written and folds at the answer, for who chose it', async ({ page }) => {
		await open(page, { locale: 'en' });
		await set(page, { thinkingView: 'full' });
		await page.reload();
		await script(page, { reasoning: `**Check the memory**\n\n${about}`, reply: 'Done.', chunk: 6, delayMs: 40 });
		await send(page, 'Think');
		await expect(think(page)).toHaveAttribute('aria-expanded', 'true');
		await expect(line(page)).toHaveText('Thinking');
		// Folded by hand, it still says what the model thinks about.
		await think(page).click();
		await expect(line(page)).toHaveText('Check the memory');
		await expect(page.locator('.msg-ai .body')).toContainText('Done.', { timeout: 15_000 });
		await expect(think(page)).toHaveAttribute('aria-expanded', 'false');
		await go(page, 'settings/chat');
		await expect(page.getByRole('group', { name: 'How to show the thinking' })).toBeVisible();
		await expect(page.getByText('Lines of thinking in Hebrew')).toHaveCount(0);
	});

	test('in a narrow window the button stays inside the message', async ({ page }) => {
		await page.setViewportSize({ width: 420, height: 800 });
		await open(page, { inspector: false });
		await script(page, { reasoning: `Petals drift sideways whenever somebody scrolls too fast, which looks odd.\n\n${about.repeat(2)}`, reply: 'Done.', chunk: 6, delayMs: 40 });
		await send(page, 'One');
		await expect(line(page)).toContainText('Petals');
		const [button, message] = [(await think(page).boundingBox())!, (await page.locator('.msg-ai').boundingBox())!];
		expect(button.x).toBeGreaterThanOrEqual(message.x - 0.5);
		expect(button.x + button.width).toBeLessThanOrEqual(message.x + message.width + 0.5);
	});
});

// A picture of two colors, and a video of one second, made in the page.
const picture = (page: Page, width: number, height: number) =>
	page.evaluate(([w, h]) => {
		const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
		const context = canvas.getContext('2d')!;
		const shade = context.createLinearGradient(0, 0, w!, h!);
		shade.addColorStop(0, '#2b7fb8');
		shade.addColorStop(1, '#f2b25c');
		context.fillStyle = shade;
		context.fillRect(0, 0, w!, h!);
		context.fillStyle = '#fff';
		context.beginPath();
		context.arc(w! / 2, h! / 2, Math.min(w!, h!) / 4, 0, 7);
		context.fill();
		return canvas.toDataURL('image/png').split(',')[1]!;
	}, [width, height]).then((data) => Buffer.from(data, 'base64'));
const video = (page: Page, width: number, height: number) =>
	page.evaluate(async ([w, h]) => {
		const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
		const context = canvas.getContext('2d')!;
		const record = async () => {
			const recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: 'video/webm' });
			const parts: Blob[] = [];
			recorder.ondataavailable = ({ data }) => parts.push(data);
			const ended = new Promise((done) => (recorder.onstop = done));
			recorder.start();
			for (let index = 0; index < 25; index++) {
				context.fillStyle = `hsl(${200 + index * 4} 60% 45%)`;
				context.fillRect(0, 0, w!, h!);
				await new Promise((next) => setTimeout(next, 40));
			}
			recorder.stop();
			await ended;
			return new Blob(parts);
		};
		// On a busy computer the recorder may end before its first picture, and the file is empty.
		let file = await record();
		for (let tries = 0; file.size < 3000 && tries < 8; tries++) file = await record();
		const bytes = new Uint8Array(await file.arrayBuffer());
		return btoa(bytes.reduce((text, byte) => text + String.fromCharCode(byte), ''));
	}, [width, height]).then((data) => Buffer.from(data, 'base64'));
const attach = (page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) => page.locator('.composer input[type=file]').setInputFiles(files);
const media = (page: Page, place: string) => page.locator(`${place} .media`);
const drawn = (page: Page, place: string) => expect.poll(() => page.locator(`${place} .media img`).evaluateAll((images: HTMLImageElement[]) => images.length > 0 && images.every((image) => image.complete && image.naturalWidth > 0))).toBe(true);

test.describe('pictures and videos of a message', () => {
	test('a picture is a square in the message box and has its own shape in the message', async ({ page }) => {
		await open(page);
		await attach(page, [{ name: 'garden.png', mimeType: 'image/png', buffer: await picture(page, 1600, 900) }]);
		await drawn(page, '.composer');
		const small = (await media(page, '.composer').boundingBox())!;
		expect([small.width, small.height]).toEqual([92, 92]);
		await expect(page.locator('.composer .attach')).toHaveCount(0);
		expect(await axe(page)).toEqual([]);
		// The X is in the corner, and the keyboard reaches it.
		const x = page.getByRole('button', { name: 'הסרת garden.png' });
		const corner = (await x.boundingBox())!;
		expect(corner.x - small.x).toBeLessThan(8);
		expect(corner.y - small.y).toBeLessThan(8);
		await x.focus();
		await page.keyboard.press('Enter');
		await expect(media(page, '.composer')).toHaveCount(0);
		await attach(page, [{ name: 'garden.png', mimeType: 'image/png', buffer: await picture(page, 1600, 900) }]);
		await drawn(page, '.composer');
		await send(page, 'What is here?');
		await drawn(page, '.msg-user');
		const large = (await media(page, '.msg-user').boundingBox())!;
		expect(large.width).toBe(280);
		expect(large.height).toBe(158);
		await expect(page.locator('.msg-ai .body')).not.toBeEmpty();
		expect(await axe(page)).toEqual([]);
		await page.getByRole('button', { name: 'תצוגה של garden.png' }).click();
		await expect(page.locator('.side-panel').getByRole('img', { name: 'garden.png' })).toBeVisible();
	});

	test('several pictures are equal squares, and the other files stand under them as before', async ({ page }) => {
		await open(page);
		const pictures = await Promise.all([[900, 1600], [1600, 900], [3000, 90]].map(async ([w, h], index) => ({ name: `p${index}.png`, mimeType: 'image/png', buffer: await picture(page, w!, h!) })));
		await attach(page, [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('the notes') }, ...pictures]);
		await expect(media(page, '.composer')).toHaveCount(3);
		await expect(page.locator('.composer .attach')).toHaveCount(1);
		await send(page, 'Compare');
		await drawn(page, '.msg-user');
		const boxes = await Promise.all((await media(page, '.msg-user').all()).map(async (item) => (await item.boundingBox())!));
		for (const box of boxes) expect([box.width, box.height]).toEqual([138, 138]);
		expect(new Set(boxes.map((box) => box.y)).size).toBe(1);
		const chip = (await page.locator('.msg-user .attach').boundingBox())!;
		expect(chip.y).toBeGreaterThanOrEqual(boxes[0]!.y + 138);
		await expect(page.locator('.msg-user').getByRole('list', { name: 'קבצים מצורפים' }).getByRole('listitem')).toHaveCount(4);
	});

	test('a video shows a picture out of it, a play mark and its length', async ({ page }) => {
		await open(page, { locale: 'en', theme: 'dark' });
		await attach(page, [{ name: 'clip.webm', mimeType: 'video/webm', buffer: await video(page, 320, 480) }]);
		await drawn(page, '.composer');
		await expect(media(page, '.composer').locator('.play')).toBeVisible();
		await expect(media(page, '.composer').locator('.length')).toHaveText(/^0?0:01$/);
		await send(page, 'What happens here?');
		await drawn(page, '.msg-user');
		const box = (await media(page, '.msg-user').boundingBox())!;
		expect(box.height).toBeCloseTo(220, 0);
		expect(box.width).toBeCloseTo(147, 0);
		await page.getByRole('button', { name: /^Preview of clip\.webm/ }).click();
		await expect(page.locator('.side-panel video')).toBeVisible();
	});

	test('an old message without sizes, and a file that cannot be shown, keep their place', async ({ page }) => {
		await open(page);
		const good = (await (await page.request.post('/api/attachments', { data: await picture(page, 400, 400), headers: { 'Content-Type': 'image/png', 'X-File-Name': 'old.png' } })).json()) as { id: string };
		const bad = (await (await page.request.post('/api/attachments', { data: Buffer.from('not a picture'), headers: { 'Content-Type': 'image/png', 'X-File-Name': 'bad.png' } })).json()) as { id: string };
		const messages = [good.id, bad.id].map((attachment, index) => ({ id: `u${index}`, parent: index ? 'u0' : null, children: index ? [] : ['u1'], role: 'user', content: `Question ${index}`, created_at: 1000 + index, extra: [{ type: 'image', name: index ? 'bad.png' : 'old.png', size: 13, attachment }] }));
		await go(page, `chat/${await store(page, 'old', [], { messages, current: 'u1' })}`);
		const old = page.locator('[data-message="u0"] .media');
		await expect(old).toBeVisible();
		const box = (await old.boundingBox())!;
		expect([box.width, box.height]).toEqual([200, 150]);
		await expect(page.locator('[data-message="u1"] .attach')).toContainText('bad.png');
		await expect(page.locator('[data-message="u1"] .media')).toHaveCount(0);
	});
});

test.describe('the movement of the button', () => {
	test.use({ contextOptions: { reducedMotion: 'no-preference' } });
	test('a new line rolls in with one light, and nothing moves between two lines', async ({ page }) => {
		await open(page, { live: loaded });
		await script(page, { reasoning: `**Check the memory**\n\n${about}\n\n**Compare the available options**\n\n${about.repeat(3)}`, reply: 'Done.', chunk: 6, delayMs: 45 });
		const moving = () => think(page).evaluate((button) => button.getAnimations({ subtree: true }).filter((animation) => !(animation instanceof CSSTransition) && animation.playState === 'running').length);
		// The page looks in every frame. The movement takes half a second, and a look from outside can come after it.
		const most = page.evaluate(async (words) => {
			let most = 0;
			let end = performance.now() + 30_000;
			for (let seen = false; performance.now() < end; ) {
				await new Promise(requestAnimationFrame);
				const button = [...document.querySelectorAll('.msg-ai .think')].at(-1);
				if (button?.querySelector('.step')?.textContent !== words) continue;
				if (!seen) end = performance.now() + 1200;
				seen = true;
				most = Math.max(most, button.getAnimations({ subtree: true }).filter((animation) => !(animation instanceof CSSTransition) && animation.playState === 'running').length);
			}
			return most;
		}, 'השוואה בין האפשרויות הזמינות');
		await send(page, 'Think');
		await expect(line(page)).toHaveText('השוואה בין האפשרויות הזמינות', { timeout: 15_000 });
		expect(await most).toBeGreaterThan(2);
		expect(await moving()).toBe(0);
		await expect(think(page).locator('.old')).toHaveCount(0);
		await expect(page.locator('.msg-ai .body')).toContainText('Done.', { timeout: 25_000 });
		await page.waitForTimeout(900);
		expect(await moving()).toBe(0);
		// The shade ends where the button ends.
		const [button, skin] = [(await think(page).boundingBox())!, (await think(page).locator('.skin').boundingBox())!];
		expect(Math.abs(button.width - skin.width)).toBeLessThan(1);
	});
});
