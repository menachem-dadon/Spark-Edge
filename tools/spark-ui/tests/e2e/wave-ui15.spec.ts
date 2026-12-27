// Wave UI-15: the screen of the conversation. A conversation opens whole and at once, a question goes to the top, an answer is
// written evenly under it, and a new chat has its message box in the middle. These tests run with less motion; the movement
// itself is in wave-ui15-motion.spec.ts.
import { expect, test, type Page } from '@playwright/test';
import { axe, go } from './helpers';
import { composer, loaded, open, script, store } from './ui11-helpers';

const list = (page: Page) => page.locator('.msgs');
const endButton = (page: Page) => page.locator('.to-end');
const top = (page: Page, selector: string) => page.locator(selector).last().evaluate((element) => element.getBoundingClientRect().top);
const answer = (index: number) => `Answer ${index}. The engine reads the experts it needs from the drive, and keeps the hot ones in memory.\n\n- the first point\n- the second point, with **bold** text\n\n\`\`\`python\nprint(${index})\n\`\`\`\n\nOne more paragraph with enough words for two lines at this width of the window, so the message is tall.`;
const talk = (pairs: number, name = 'Question') => Array.from({ length: pairs * 2 }, (_, index) => (index % 2 ? answer(index) : `${name} ${index}: how does the cache work?`));

async function send(page: Page, text: string): Promise<void> {
	await composer(page).fill(text);
	await composer(page).press('Enter');
}
const ended = (page: Page) => expect(page.locator('.msg-ai.streaming')).toHaveCount(0, { timeout: 20_000 });

// The first message in view and where it stands, as a reader would remember it.
const place = (page: Page) =>
	page.evaluate(() => {
		const edge = document.querySelector('.msgs')!.getBoundingClientRect().top;
		const item = [...document.querySelectorAll<HTMLElement>('.msgs-inner > [data-message]')].find((element) => element.getBoundingClientRect().bottom > edge + 1);
		return { id: item?.dataset.message, at: Math.round((item?.getBoundingClientRect().top ?? 0) - edge) };
	});

test.describe('opening a conversation (UI-15.1)', () => {
	test('no message shows empty, in any frame', async ({ page }) => {
		await open(page);
		const id = await store(page, 'long', talk(20));
		await page.evaluate(() => {
			const seen: number[] = [];
			(window as unknown as { seen: number[] }).seen = seen;
			// Right after each picture: the messages in view that have no text yet.
			const channel = new MessageChannel();
			channel.port1.onmessage = () => {
				const view = document.querySelector('.msgs')?.getBoundingClientRect();
				const messages = [...document.querySelectorAll('.msgs-inner > [data-message]')].filter((item) => { const box = item.getBoundingClientRect(); return view && box.bottom > view.top && box.top < view.bottom; });
				if (messages.length) seen.push(messages.filter((item) => item.querySelector('.md:not([data-ready])')).length);
				requestAnimationFrame(look);
			};
			const look = () => channel.port2.postMessage(0);
			requestAnimationFrame(look);
		});
		await go(page, `chat/${id}`);
		await expect(page.locator('.msg-ai .codeblock').last()).toBeVisible();
		await page.waitForTimeout(500);
		const seen = () => page.evaluate(() => (window as unknown as { seen: number[] }).seen);
		await expect.poll(async () => (await seen()).length).toBeGreaterThan(5);
		expect(Math.max(...(await seen()))).toBe(0);
	});

	test('the text stays on its pixel while the messages above it are drawn', async ({ page }) => {
		await open(page);
		await go(page, `chat/${await store(page, 'long', talk(20))}`);
		await expect(page.locator('.msg-user').last()).toBeVisible();
		const places = await page.evaluate(async () => {
			const seen = new Set<number>();
			const messages = () => document.querySelectorAll('.msgs-inner > [data-message]').length;
			const first = messages();
			for (let frame = 0; frame < 600 && document.querySelector('.msgs-inner > .spacer'); frame++) {
				// Right after the picture.
				await new Promise<void>((next) => requestAnimationFrame(() => { const channel = new MessageChannel(); channel.port1.onmessage = () => next(); channel.port2.postMessage(0); }));
				seen.add(Math.round([...document.querySelectorAll('.msg-user')].at(-1)!.getBoundingClientRect().top * 20) / 20);
			}
			return { first, last: messages(), seen: [...seen] };
		});
		expect(places.first).toBeLessThan(40);
		expect(places.last).toBe(40);
		expect(Math.max(...places.seen) - Math.min(...places.seen)).toBeLessThanOrEqual(0.1);
	});

	test('a conversation that was open comes back to the same place, and to its end after a new start', async ({ page }) => {
		await open(page);
		const long = await store(page, 'long', talk(20));
		const short = await store(page, 'short', talk(1));
		await go(page, `chat/${long}`);
		await expect(page.locator('.msg-ai .codeblock').last()).toBeVisible();
		const box = (await list(page).boundingBox())!;
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.wheel(0, -2400);
		await expect(endButton(page)).toBeVisible();
		await page.waitForTimeout(500);
		const left = await place(page);
		await go(page, `chat/${short}`);
		await expect(page.locator('.msgs-inner > [data-message]')).toHaveCount(2);
		await go(page, `chat/${long}`);
		await expect(endButton(page)).toBeVisible();
		await page.waitForTimeout(400);
		const back = await place(page);
		expect(back.id).toBe(left.id);
		expect(Math.abs(back.at - left.at)).toBeLessThanOrEqual(2);
		await page.reload();
		await expect(page.locator('.msg-ai .codeblock').last()).toBeVisible();
		await expect(endButton(page)).toBeHidden();
	});
});

test.describe('a question goes to the top (UI-15.2)', () => {
	test('a short answer does not move the page, and its free space goes when the conversation opens again', async ({ page }) => {
		await open(page);
		await go(page, `chat/${await store(page, 'talk', talk(3))}`);
		await expect(page.locator('.msg-ai .codeblock').last()).toBeVisible();
		await script(page, { reply: 'A short answer, in one line.', chunk: 3, delayMs: 60 });
		await send(page, 'And in short?');
		await expect(page.locator('.msg-ai.streaming')).toBeVisible();
		const edge = (await list(page).boundingBox())!.y;
		await expect.poll(async () => (await top(page, '.msg-user')) - edge).toBeLessThan(40);
		const before = await top(page, '.msg-user');
		await ended(page);
		await page.waitForTimeout(400);
		expect(Math.abs((await top(page, '.msg-user')) - before)).toBeLessThanOrEqual(1);
		await expect(endButton(page)).toBeHidden();
		await page.reload();
		await expect(page.locator('.msg-ai').last()).toContainText('in one line');
		await expect.poll(async () => (await top(page, '.msg-user')) - edge).toBeGreaterThan(100);
	});

	test('a long question leaves only its end in view, so the answer has room', async ({ page }) => {
		await open(page);
		await go(page, `chat/${await store(page, 'talk', talk(2))}`);
		await expect(page.locator('.msg-ai .codeblock').last()).toBeVisible();
		await script(page, { reply: 'Fine.', delayMs: 40 });
		await send(page, Array.from({ length: 40 }, (_, index) => `line ${index}`).join('\n'));
		await ended(page);
		await page.waitForTimeout(400);
		const view = (await list(page).boundingBox())!;
		const question = (await page.locator('.msg-user').last().boundingBox())!;
		const visible = question.y + question.height - view.y;
		expect(question.y).toBeLessThan(view.y);
		expect(visible).toBeGreaterThan(40);
		expect(visible).toBeLessThanOrEqual(view.height * 0.45);
	});
});

test.describe('the writing (UI-15.3)', () => {
	test.describe('with motion', () => {
		test.use({ contextOptions: { reducedMotion: 'no-preference' } });

		test('letters that come in large pieces show evenly, and the text is whole at the end', async ({ page }) => {
			await open(page);
			const reply = Array.from({ length: 12 }, (_, index) => `Sentence ${index} has a few plain words in it.`).join(' ');
			await script(page, { reply, chunk: 40, delayMs: 200 });
			await send(page, 'Write');
			await expect(page.locator('.msg-ai.streaming .md')).toContainText('Sentence 0');
			const steps = await page.evaluate(async () => {
				const sizes: number[] = [];
				let last = -1;
				while (document.querySelector('.msg-ai.streaming')) {
					const length = document.querySelector('.msg-ai .md')!.textContent!.length;
					if (last >= 0 && length !== last) sizes.push(length - last);
					last = length;
					await new Promise(requestAnimationFrame);
				}
				return sizes.sort((a, b) => a - b);
			});
			expect(steps.length).toBeGreaterThan(20);
			expect(steps[steps.length >> 1]).toBeLessThan(20);
			await expect(page.locator('.msg-ai .md')).toHaveText(reply);
			// Nothing stays lighter than the rest.
			await expect.poll(() => page.evaluate(() => [...CSS.highlights].filter(([name]) => name.startsWith('spark-new')).reduce((sum, [, ranges]) => sum + ranges.size, 0))).toBe(0);
		});

		// A word that grows letter by letter jumps to the next line, and in Hebrew moves in its line. A letter that gets its color
		// and loses it again blinks. Both showed most with a slow model.
		test('a slow model shows whole words only, and no word gets lighter again', async ({ page }) => {
			await open(page);
			const reply = 'The engine reads **the hot experts** from the drive, and `keeps them` in memory.\n\n- the first point is here\n- the second one has 3.14 in it\n\nThe last words of the answer.';
			await script(page, { reply, chunk: 4, delayMs: 130 });
			await page.evaluate(() => {
				const seen: { text: string; light: number[] }[] = [];
				(window as unknown as { seen: typeof seen }).seen = seen;
				const channel = new MessageChannel();
				channel.port1.onmessage = () => {
					const root = document.querySelector('.msg-ai .md');
					if (root && document.querySelector('.msg-ai.streaming')) {
						const starts = new Map<Node, number>();
						let text = '';
						const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
						while (walker.nextNode()) {
							starts.set(walker.currentNode, text.length);
							text += walker.currentNode.textContent;
						}
						// How far each letter is on its way to the full color.
						const light = Array.from(text, () => 99);
						for (const [name, ranges] of CSS.highlights) {
							if (!name.startsWith('spark-new-')) continue;
							for (const range of ranges) for (let at = range.startOffset; at < range.endOffset; at++) light[starts.get(range.startContainer)! + at] = Number(name.slice(10));
						}
						seen.push({ text, light });
					}
					requestAnimationFrame(next);
				};
				const next = () => channel.port2.postMessage(0);
				requestAnimationFrame(next);
			});
			await send(page, 'Write');
			await expect(page.locator('.msg-ai.streaming .md')).toContainText('The engine');
			await ended(page);
			const seen = await page.evaluate(() => (window as unknown as { seen: { text: string; light: number[] }[] }).seen);
			const all = new Set((await page.locator('.msg-ai .md').innerText()).split(/\s+/));
			const pieces = new Set<string>();
			let again = 0;
			let whole = 0;
			for (const [index, { text, light }] of seen.entries()) {
				for (const word of text.split(/\s+/)) if (word && !all.has(word)) pieces.add(word);
				const before = seen[index - 1];
				if (!before) continue;
				for (let at = 0; at < text.length; at++) {
					if (!text[at]!.trim()) continue;
					if (at >= before.text.length) whole += light[at] === 99 ? 1 : 0;
					else if (text.startsWith(before.text) && light[at]! < before.light[at]!) again++;
				}
			}
			expect(seen.length).toBeGreaterThan(50);
			expect([...pieces]).toEqual([]);
			expect({ again, whole }).toEqual({ again: 0, whole: 0 });
		});

		// Each frame of the dot takes time from the model, so it rests while the words show that the model works.
		test('the dot of an answer rests while its words show, and blinks in the list when another conversation is open', async ({ page }) => {
			await open(page);
			await script(page, { reply: 'One two three four five six seven eight nine ten.', chunk: 2, delayMs: 400 });
			await send(page, 'Write');
			await expect(page.locator('.msg-ai .md')).toContainText('One');
			const blinks = (selector: string) => page.locator(selector).evaluate((dot) => dot.getAnimations().length);
			expect(await blinks('.gen-status .gen-dot')).toBe(0);
			expect(await blinks('.conv .gen-dot')).toBe(0);
			await page.keyboard.press('Control+n');
			await expect(page.locator('.new-chat')).toBeVisible();
			expect(await blinks('.conv .gen-dot')).toBe(1);
		});

		test('Stop shows everything that arrived, and it is what is saved', async ({ page }) => {
			await open(page);
			await script(page, { reply: Array.from({ length: 200 }, (_, index) => `word${index}`).join(' '), chunk: 30, delayMs: 120 });
			await send(page, 'Write');
			await expect(page.locator('.msg-ai .md')).toContainText('word10');
			await page.locator('.send-btn.stop').click();
			await ended(page);
			await page.waitForTimeout(300);
			const text = (await page.locator('.msg-ai .md').textContent())!.trim();
			await page.reload();
			await expect(page.locator('.msg-ai .md')).toHaveText(text);
		});
	});

	test('with less motion the text shows as it arrives, without a color of its own', async ({ page }) => {
		await open(page);
		await script(page, { reply: 'One two three four five six seven eight nine ten.', chunk: 10, delayMs: 80 });
		await send(page, 'Write');
		await expect(page.locator('.msg-ai .md')).toContainText('One');
		expect(await page.evaluate(() => [...CSS.highlights].filter(([name, ranges]) => name.startsWith('spark-new') && ranges.size > 0).length)).toBe(0);
		await expect(page.locator('.msg-ai .md')).toHaveText('One two three four five six seven eight nine ten.');
	});
});

test.describe('a new chat (UI-15.5)', () => {
	const boxes = async (page: Page) => ({ title: (await page.locator('.new-chat h2').boundingBox())!, box: (await page.locator('.composer').boundingBox())!, main: (await page.locator('.chat-main').boundingBox())! });

	test('the message box is in the middle with the ideas under it, and goes to the bottom with the first question', async ({ page }) => {
		await open(page);
		await expect(page.locator('.new-ideas .suggest').first()).toBeVisible();
		const { title, box, main } = await boxes(page);
		const ideas = (await page.locator('.suggests').boundingBox())!;
		expect(title.y + title.height).toBeLessThanOrEqual(box.y);
		expect(ideas.y).toBeGreaterThanOrEqual(box.y + box.height);
		expect(Math.abs(box.y + box.height / 2 - (main.y + main.height / 2))).toBeLessThan(main.height * 0.12);
		expect(await axe(page)).toEqual([]);
		await script(page, { reply: 'Hello.' });
		await send(page, 'First');
		await expect(page.locator('.msg-ai')).toContainText('Hello.');
		await expect(page.locator('.new-ideas')).toHaveCount(0);
		const after = (await page.locator('.composer').boundingBox())!;
		expect(main.y + main.height - (after.y + after.height)).toBeLessThan(60);
		await expect(composer(page)).toBeFocused();
		// Back to a new chat, the box is in the middle again and keeps the focus.
		await page.keyboard.press('Control+n');
		await expect(page.locator('.new-ideas .suggest').first()).toBeVisible();
		await expect(composer(page)).toBeFocused();
		expect(Math.abs((await page.locator('.composer').boundingBox())!.y - box.y)).toBeLessThanOrEqual(1);
	});

	test('a low window keeps the box at the bottom, with everything in reach', async ({ page }) => {
		await page.setViewportSize({ width: 1000, height: 540 });
		await open(page);
		await expect(page.locator('.suggest').first()).toBeVisible();
		const { box, main } = await boxes(page);
		const ideas = (await page.locator('.suggests').boundingBox())!;
		expect(ideas.y).toBeLessThan(box.y);
		expect(main.y + main.height - (box.y + box.height)).toBeLessThan(60);
	});

	test('the list of "/" stays in the room above the box, and its rows scroll there', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 600 });
		await open(page);
		await expect(page.locator('.new-ideas .suggest').first()).toBeVisible();
		await composer(page).press('/');
		const options = page.locator('.slash').getByRole('option');
		await expect(options).toHaveCount(6);
		const { box, main } = await boxes(page);
		const menu = (await page.locator('.slash').boundingBox())!;
		expect(menu.y).toBeGreaterThanOrEqual(main.y);
		expect(menu.y + menu.height).toBeLessThanOrEqual(box.y);
		expect(menu.height).toBeGreaterThan(100);
		expect(await axe(page)).toEqual([]);
		for (const [key, option] of [['ArrowUp', options.last()], ['ArrowDown', options.first()]] as const) {
			await page.keyboard.press(key);
			await expect(option).toHaveAttribute('aria-selected', 'true');
			const row = (await option.boundingBox())!;
			expect(row.y).toBeGreaterThanOrEqual(menu.y);
			expect(row.y + row.height).toBeLessThanOrEqual(menu.y + menu.height);
		}
	});

	test('a longer text does not move the title, and the ideas do not change by themselves', async ({ page }) => {
		await open(page);
		await expect(page.locator('.new-ideas .suggest').first()).toBeVisible();
		const ideas = await page.locator('.suggest').allTextContents();
		const before = await boxes(page);
		await composer(page).fill('one\ntwo\nthree\nfour');
		await page.waitForTimeout(300);
		const after = await boxes(page);
		expect(after.box.height).toBeGreaterThan(before.box.height);
		expect(Math.abs(after.box.y - before.box.y)).toBeLessThanOrEqual(1);
		expect(Math.abs(after.title.y - before.title.y)).toBeLessThanOrEqual(1);
		await composer(page).fill('');
		expect(await page.locator('.suggest').allTextContents()).toEqual(ideas);
	});
});

test.describe('the thinking, the end button and the edges (UI-15.6)', () => {
	test('while the thinking is folded, the step that the model is at shows beside the button', async ({ page }) => {
		await open(page);
		const steps = ['Reading the question', 'Checking the memory', 'Comparing the drives', 'Planning the answer'];
		await script(page, { reasoning: steps.map((step) => `**${step}**\n\n${'The model writes a few sentences about it here. '.repeat(5)}`).join('\n\n'), reply: 'Done.', chunk: 6, delayMs: 40 });
		await send(page, 'Think');
		await expect(page.locator('.think')).toHaveAttribute('aria-expanded', 'true');
		await expect(page.locator('.think-line')).toHaveCount(0);
		await page.locator('.think').click();
		const line = page.locator('.think-line .step').last();
		await expect(line).toHaveText(steps[0]!);
		expect((await page.locator('.think-row').boundingBox())!.height).toBeLessThan(40);
		// It stands next to its button, also in Hebrew.
		const [button, step] = [(await page.locator('.think').boundingBox())!, (await line.boundingBox())!];
		expect(Math.abs(button.x - (step.x + step.width))).toBeLessThan(16);
		expect(await axe(page)).toEqual([]);
		await expect(line).toHaveText(/^(Checking|Comparing|Planning) the \w+$/);
		// The thinking alone takes more than five seconds.
		await expect(page.locator('.msg-ai .body')).toContainText('Done.', { timeout: 15000 });
		await expect(page.locator('.think-line')).toHaveCount(0);
	});

	test('the end button says that there is new text, also to a screen reader', async ({ page }) => {
		await open(page, { locale: 'en' });
		await go(page, `chat/${await store(page, 'talk', talk(6))}`);
		await expect(page.locator('.msg-ai .codeblock').last()).toBeVisible();
		const box = (await list(page).boundingBox())!;
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.wheel(0, -900);
		await expect(page.getByRole('button', { name: 'To the last message', exact: true })).toBeVisible();
		await expect(page.locator('.to-end.unread')).toHaveCount(0);
		await script(page, { reply: Array.from({ length: 80 }, (_, index) => `Line ${index}`).join('\n\n'), chunk: 6, delayMs: 20 });
		await send(page, 'More');
		await expect(page.locator('.msg-ai.streaming')).toBeVisible();
		await expect.poll(() => list(page).evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(400);
		await page.waitForTimeout(600);
		await page.mouse.wheel(0, -500);
		await expect(page.getByRole('button', { name: 'To the last message, there is new text' })).toBeVisible();
		await page.locator('.to-end').click();
		await expect(endButton(page)).toBeHidden();
	});

	test('thinking that folds by itself brings the end to a reader who left it, and the button goes', async ({ page }) => {
		await open(page);
		await script(page, { reasoning: Array.from({ length: 40 }, (_, index) => `Step ${index} of the thinking.`).join('\n\n'), reply: 'Short.', chunk: 30, delayMs: 40 });
		await send(page, 'Think');
		await expect.poll(() => page.evaluate(() => { const box = document.querySelector('.msgs'); return box ? box.scrollHeight - box.clientHeight : 0; })).toBeGreaterThan(200);
		const box = (await list(page).boundingBox())!;
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		await page.mouse.wheel(0, -200);
		await expect(page.locator('.to-end.unread')).toBeVisible();
		await expect(page.locator('.think')).toHaveAttribute('aria-expanded', 'false', { timeout: 15_000 });
		await expect(page.locator('.msg-ai .body')).toHaveText('Short.');
		await expect(endButton(page)).toHaveCount(0);
	});

	test('the upper edge fades only over text that went up, and leaves the scroll bar and every press alone', async ({ page }) => {
		await open(page);
		await go(page, `chat/${await store(page, 'talk', talk(6))}`);
		await expect(page.locator('.msg-ai .codeblock').last()).toBeVisible();
		const edge = () => page.locator('.msgs-wrap').evaluate((element) => { const style = getComputedStyle(element, '::before'); return { opacity: style.opacity, press: style.pointerEvents, side: parseFloat(style.insetInlineEnd) }; });
		await expect.poll(async () => (await edge()).opacity).toBe('1');
		expect(await edge()).toMatchObject({ press: 'none', side: 14 });
		await list(page).evaluate((element) => (element.scrollTop = 0));
		await expect.poll(async () => (await edge()).opacity).toBe('0');
	});
});

test.describe('the send button', () => {
	// What the button shows, in the order it showed it.
	const icons = async (page: Page) => {
		await page.evaluate(() => {
			const seen: string[] = [];
			(window as unknown as { labels: string[] }).labels = seen;
			const look = () => {
				const label = document.querySelector('.send-btn')?.getAttribute('aria-label') ?? '';
				if (label !== seen.at(-1)) seen.push(label);
			};
			look();
			new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-label'] });
		});
		return () => page.evaluate(() => (window as unknown as { labels: string[] }).labels);
	};
	// The manager takes its time to make the conversation.
	const slowly = (page: Page) =>
		page.route('**/api/conversations', async (route) => {
			if (route.request().method() === 'POST') await new Promise((next) => setTimeout(next, 500));
			await route.continue();
		});

	test('turns from send to stop at the press, also while a new conversation is made', async ({ page }) => {
		await open(page, { locale: 'en' });
		await slowly(page);
		await script(page, { reply: 'One two three four five six.', chunk: 2, delayMs: 60 });
		await composer(page).fill('First');
		const seen = await icons(page);
		await composer(page).press('Enter');
		await expect(page.locator('.send-btn.stop')).toBeVisible({ timeout: 300 });
		// Another Enter before the answer began is not a stop.
		await composer(page).press('Enter');
		await expect(page.locator('.msg-ai .md')).toHaveText('One two three four five six.');
		await ended(page);
		const labels = await seen();
		expect(labels.slice(0, 2)).toEqual(['Send', 'Stop']);
		expect(labels.filter((label) => label === 'Stop')).toHaveLength(1);
	});

	test('a stop before the answer began stops it', async ({ page }) => {
		await open(page, { locale: 'en' });
		await slowly(page);
		await script(page, { reply: Array.from({ length: 200 }, (_, index) => `word${index}`).join(' '), chunk: 4, delayMs: 60 });
		await composer(page).fill('First');
		await composer(page).press('Enter');
		await page.locator('.send-btn.stop').click();
		await expect(page.locator('.msg-user')).toHaveCount(1);
		await ended(page);
		await expect(page.locator('.msg-ai')).not.toContainText('word20');
		await expect(composer(page)).toBeFocused();
	});

	test('its icon stands on a whole pixel in every scale of Windows', async ({ page }) => {
		await open(page);
		await composer(page).fill('Text');
		await expect(page.locator('.send-btn .glyph')).toHaveCount(1);
		const [button, glyph] = [(await page.locator('.send-btn').boundingBox())!, (await page.locator('.send-btn .glyph').boundingBox())!];
		// 125%, 150% and 175% of four pixels are whole pixels.
		expect((glyph.x - button.x) % 4).toBeCloseTo(0, 3);
		expect((glyph.y - button.y) % 4).toBeCloseTo(0, 3);
	});
});

test('a question that was not accepted comes back to the box in the middle of a new chat', async ({ page }) => {
	await open(page, { live: loaded });
	await page.route('**/api/conversations', (route) => (route.request().method() === 'POST' ? route.abort() : route.fallback()));
	await send(page, 'Keep me');
	await expect(composer(page)).toHaveValue('Keep me');
	await expect(page.locator('.new-ideas')).toBeVisible();
});
