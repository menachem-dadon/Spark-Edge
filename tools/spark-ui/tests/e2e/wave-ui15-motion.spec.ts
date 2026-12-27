// Wave UI-15: how the conversation moves, with the motion on. It reads the places of the parts in every frame, so a jump that
// lasts one frame fails here. This file runs alone, after the other groups (run-groups.mjs).
import { expect, test, type Page } from '@playwright/test';
import { go } from './helpers';
import { composer, open, script, store } from './ui11-helpers';

test.use({ contextOptions: { reducedMotion: 'no-preference' } });

// The most that text may move in one frame of 60 Hz while an answer is written. Before this wave it was 21 to 87.
const STEP = 8;

const REPLY = [
	'The engine keeps the experts that it needs often in memory, so a long answer on a small computer reads less from the drive.',
	'- a part that is in use stays in memory\n- a part that was not used leaves, and another one takes its place\n- the **difference** shows mostly in a long conversation',
	'The more memory is free, the more experts fit in it. So it is worth closing heavy programs before a large model runs, and leaving them closed until the answer ends.',
	'```python\ndef total(values):\n    return sum(value * 2 for value in values if value > 0)\n\nprint(total([1, 2, 3]))\n```',
	'| Part | Size |\n| --- | --- |\n| experts | 17 GB |\n| shared | 1.6 GB |',
	'In short, the cache is a trade between memory and speed, and the program chooses it alone by what is free in the computer. It can be changed in the settings, but most of the time there is no need.'
].join('\n\n');
const talk = (pairs: number) => Array.from({ length: pairs * 2 }, (_, index) => (index % 2 ? `Answer ${index}. ${REPLY}` : `Question ${index}?`));

interface Sample {
	at: number;
	[name: string]: number | null;
}

// Reads, after the layout of every frame, the places of the parts: a name and "selector|edge". The last match counts.
async function watch(page: Page, parts: Record<string, string>): Promise<() => Promise<Sample[]>> {
	await page.evaluate((all) => {
		const samples: Record<string, number | null>[] = [];
		const state = { samples, on: true };
		(window as unknown as { watched: typeof state }).watched = state;
		const channel = new MessageChannel();
		channel.port1.onmessage = () => {
			const sample: Record<string, number | null> = { at: performance.now() };
			for (const [name, spec] of Object.entries(all)) {
				const [selector, edge] = spec.split('|') as [string, string];
				const node = [...document.querySelectorAll<HTMLElement>(selector)].at(-1);
				const box = node?.getBoundingClientRect();
				if (!node || !box?.height) sample[name] = null;
				else if (edge === 'face') {
					// The box while it grows is drawn by its ::before.
					const face = node.dataset.growing === undefined ? null : getComputedStyle(node, '::before');
					sample[name] = face ? box.bottom - box.top - parseFloat(face.top) - parseFloat(face.bottom) - 2 : box.height;
				} else if (edge === 'scroll') sample[name] = node.scrollHeight;
				else sample[name] = box[edge as 'top' | 'bottom'];
			}
			samples.push(sample);
			if (state.on) requestAnimationFrame(next);
		};
		const next = () => channel.port2.postMessage(0);
		requestAnimationFrame(next);
	}, parts);
	return () =>
		page.evaluate(() => {
			const state = (window as unknown as { watched: { samples: Sample[]; on: boolean } }).watched;
			state.on = false;
			return state.samples;
		});
}

const known = (samples: Sample[], name: string) => samples.map((sample) => sample[name]).filter((value): value is number => value !== null && value !== undefined);
const biggest = (values: number[]) => values.slice(1).reduce((most, value, index) => Math.max(most, Math.abs(value - values[index]!)), 0);
// The values between the first one and the last one: what a movement shows and a jump does not.
const between = (values: number[]) => {
	const [first, last] = [values[0]!, values.at(-1)!];
	return new Set(values.filter((value) => Math.min(Math.abs(value - first), Math.abs(value - last)) > 2).map(Math.round)).size;
};

const send = async (page: Page, text: string) => {
	await composer(page).fill(text);
	await composer(page).press('Enter');
};

test('an answer longer than the window moves the text by small steps only, and its end does not move it', async ({ page }) => {
	test.setTimeout(90_000);
	await page.setViewportSize({ width: 1280, height: 640 });
	await open(page);
	await go(page, `chat/${await store(page, 'talk', talk(2))}`);
	await expect(page.locator('.msg-ai .codeblock').last()).toBeVisible();
	await page.waitForTimeout(500);
	await script(page, { reply: `${REPLY}\n\n${REPLY}`, chunk: 12, delayMs: 50 });
	await send(page, 'How does it work?');
	await expect(page.locator('.msg-ai.streaming .md')).toContainText('The engine');
	// The question is at its place.
	await page.waitForTimeout(900);
	const stop = await watch(page, { question: '.msg-user|top', text: '.msg-ai .md > :first-child|top' });
	await expect(page.locator('.msg-ai.streaming')).toHaveCount(0, { timeout: 60_000 });
	const endedAt = await page.evaluate(() => performance.now());
	await page.waitForTimeout(800);
	const samples = await stop();
	const text = known(samples, 'text');
	// A frame that a busy computer lost shows two steps at once.
	const steps = samples.slice(1).map((sample, index) => Math.abs(sample.text! - samples[index]!.text!) / Math.max(1, (sample.at - samples[index]!.at) / (1000 / 60)));
	const end = known(samples.filter((sample) => sample.at > endedAt - 100), 'text');
	console.log(`[motion] writing: the text went ${Math.round(text[0]! - text.at(-1)!)} px, the biggest step ${Math.max(...steps).toFixed(1)} px, at the end ${biggest(end).toFixed(1)} px`);
	expect(text[0]! - text.at(-1)!).toBeGreaterThan(200);
	expect(Math.max(...steps)).toBeLessThanOrEqual(STEP);
	expect(biggest(end)).toBeLessThanOrEqual(STEP);
	expect(await page.locator('.msgs').evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(2);
});

test('another line in the message box grows it from its edge, and what is over it goes along', async ({ page }) => {
	await open(page);
	await go(page, `chat/${await store(page, 'talk', talk(3))}`);
	await expect(page.locator('.msg-ai .codeblock').last()).toBeVisible();
	await composer(page).fill('one line');
	await page.waitForTimeout(500);
	const stop = await watch(page, { face: '.composer|face', row: '.composer .composer-row|top', text: '.msg-ai .md|bottom' });
	await composer(page).press('Shift+Enter');
	await page.waitForTimeout(700);
	const samples = await stop();
	const face = known(samples, 'face');
	console.log(`[motion] a new line: the box ${face[0]} -> ${face.at(-1)}, ${between(face)} places on the way`);
	expect(face.at(-1)! - face[0]!).toBeGreaterThan(15);
	expect(between(face)).toBeGreaterThan(5);
	expect(Math.max(...face)).toBeLessThan(face.at(-1)! + 2);
	// Its lower row stays in its place all the time.
	expect(biggest(known(samples, 'row'))).toBeLessThan(1);
	const text = known(samples, 'text');
	expect(text[0]! - text.at(-1)!).toBeGreaterThan(15);
	expect(between(text)).toBeGreaterThan(5);
});

test('the first question takes the message box down from the middle, and rises from it to the top', async ({ page }) => {
	await open(page);
	// The graphics card prepares each kind of drawing once. Windows keeps that for the next starts of the program, and the browser of
	// the tests begins without it, so one question goes before the one that is measured.
	await script(page, { reply: 'Ready.' });
	await send(page, 'Before');
	await expect(page.locator('.msg-ai')).toContainText('Ready.');
	await page.waitForTimeout(900);
	await page.keyboard.press('Control+n');
	await expect(page.locator('.suggest').first()).toBeVisible();
	await page.waitForTimeout(500);
	await script(page, { reply: 'A short answer.', delayMs: 60 });
	await composer(page).fill('The first question');
	const stop = await watch(page, { row: '.composer .composer-row|top', box: '.composer|top', face: '.composer[data-growing]|top', question: '.msg-user .bubble|top' });
	await composer(page).press('Enter');
	await expect(page.locator('.msg-ai')).toContainText('A short answer.');
	await page.waitForTimeout(900);
	const samples = await stop();
	const row = known(samples, 'row');
	const question = known(samples, 'question');
	// The box goes as one picture with all of its parts, never up, and its face is not drawn apart from them.
	const box = known(samples, 'box');
	expect(box.every((top, index) => Math.abs(row[index]! - row[0]! - (top - box[0]!)) < 0.6)).toBe(true);
	expect(Math.min(...box)).toBeGreaterThan(box[0]! - 0.6);
	expect(known(samples, 'face')).toEqual([]);
	// The question leaves when the box does.
	const left = samples.findIndex((sample) => sample.box! > box[0]! + 2);
	const shown = samples.findIndex((sample) => sample.question !== null);
	expect(shown).toBeLessThanOrEqual(left);
	console.log(`[motion] first question: the box ${Math.round(row[0]!)} -> ${Math.round(row.at(-1)!)}, ${between(row)} places; the question ${Math.round(question[0]!)} -> ${Math.round(question.at(-1)!)}, ${between(question)} places`);
	expect(row.at(-1)! - row[0]!).toBeGreaterThan(120);
	expect(between(row)).toBeGreaterThan(8);
	expect(question[0]! - question.at(-1)!).toBeGreaterThan(100);
	expect(between(question)).toBeGreaterThan(8);
	// It never goes past its place or back.
	expect(Math.max(...row)).toBeLessThan(row.at(-1)! + 3);
	await expect(composer(page)).toBeFocused();
});

test('a question in a long conversation goes up with the text above it, also while the page is busy', async ({ page }) => {
	await open(page);
	await go(page, `chat/${await store(page, 'talk', talk(4))}`);
	await expect(page.locator('.msg-ai .codeblock').last()).toBeVisible();
	await page.waitForTimeout(700);
	await script(page, { reply: 'A short answer.', firstDelayMs: 900, delayMs: 60 });
	await composer(page).fill('Another question');
	const stop = await watch(page, { question: '.msg-user .bubble|top', high: '.msgs|scroll' });
	await composer(page).press('Enter');
	await expect(page.locator('.msg-user').last()).toContainText('Another question');
	// The movements are pictures that the browser moves by itself: no work of the page takes part in them.
	const moving = await page.evaluate(() => document.getAnimations().map(({ effect }) => effect as KeyframeEffect).filter((effect) => (effect.target as Element | null)?.closest('.msgs-inner')).map((effect) => ({ part: (effect.target as Element).className.split(' ')[0], keys: Object.keys(effect.getKeyframes()[0]!) })));
	const scrolls = await page.evaluate(async () => {
		const box = document.querySelector('.msgs')!;
		const seen = new Set<number>();
		for (let index = 0; index < 20; index++) {
			seen.add(box.scrollTop);
			await new Promise(requestAnimationFrame);
		}
		return seen.size;
	});
	await page.waitForTimeout(700);
	const samples = await stop();
	const question = known(samples, 'question').filter((top, index, all) => index > all.findLastIndex((value, at) => at > 0 && value > all[at - 1]! + 5));
	console.log(`[motion] another question: ${Math.round(question[0]!)} -> ${Math.round(question.at(-1)!)}, ${between(question)} places`);
	expect(moving.length).toBeGreaterThan(1);
	for (const { keys } of moving) expect(keys.filter((key) => !['offset', 'computedOffset', 'easing', 'composite'].includes(key)).every((key) => ['translate', 'opacity'].includes(key))).toBe(true);
	expect(scrolls).toBeLessThanOrEqual(2);
	expect(question[0]! - question.at(-1)!).toBeGreaterThan(200);
	expect(between(question)).toBeGreaterThan(8);
	// Up only.
	expect(question.every((top, index) => !index || top <= question[index - 1]! + 0.6)).toBe(true);
});

test('the thinking opens and closes to its edge, and the list keeps its height on the way', async ({ page }) => {
	await open(page);
	const reasoning = Array.from({ length: 12 }, (_, index) => `Step ${index}: how much memory is free, and what the model needs.`).join('\n\n');
	await script(page, { reasoning, reply: 'The answer itself.', chunk: 200, delayMs: 5 });
	await send(page, 'Think');
	await expect(page.locator('.msg-ai.streaming')).toHaveCount(0, { timeout: 20_000 });
	await expect(page.locator('.msg-ai .body')).toContainText('The answer itself.');
	await expect(page.locator('.think')).toHaveAttribute('aria-expanded', 'false');
	await page.waitForTimeout(700);
	for (const way of ['opens', 'closes'] as const) {
		const stop = await watch(page, { button: '.think|top', text: '.msg-ai .body|top', high: '.msgs|scroll' });
		await page.locator('.think').click();
		await page.waitForTimeout(900);
		const samples = await stop();
		const text = known(samples, 'text');
		console.log(`[motion] the thinking ${way}: the answer ${Math.round(text[0]!)} -> ${Math.round(text.at(-1)!)}, ${between(text)} places`);
		expect(Math.abs(text.at(-1)! - text[0]!)).toBeGreaterThan(100);
		expect(between(text)).toBeGreaterThan(8);
		// The button that was pressed stays under the pointer.
		expect(biggest(known(samples, 'button'))).toBeLessThan(1);
		// The height changes once, so the scroll bar does not run.
		expect(new Set(known(samples, 'high')).size).toBeLessThanOrEqual(2);
	}
});

test('the thinking that is pressed twice in a row ends as the last press left it', async ({ page }) => {
	await open(page);
	await script(page, { reasoning: Array.from({ length: 12 }, (_, index) => `Step ${index}.`).join('\n\n'), reply: 'The answer itself.', chunk: 200, delayMs: 5 });
	await send(page, 'Think');
	await expect(page.locator('.msg-ai.streaming')).toHaveCount(0, { timeout: 20_000 });
	for (const presses of [2, 3]) {
		await page.locator('.think').evaluate(async (button: HTMLElement, count) => {
			for (let index = 0; index < count; index++) {
				button.click();
				await new Promise((next) => setTimeout(next, 60));
			}
		}, presses);
		await page.waitForTimeout(700);
		const open = presses === 3;
		await expect(page.locator('.think')).toHaveAttribute('aria-expanded', String(open));
		await expect(page.locator('.think-body')).toBeVisible({ visible: open });
		expect(await page.locator('.think-body').evaluate((element) => element.style.position)).toBe('');
	}
});

test('a conversation opens whole and comes back at once', async ({ page }) => {
	await open(page);
	const long = await store(page, 'long', talk(20));
	const short = await store(page, 'short', talk(1));
	// The time from the press to a whole picture of the conversation.
	const time = (id: string, count: number) =>
		page.evaluate(
			async ([href, least]) => {
				const link = document.createElement('a');
				link.href = href;
				document.querySelector('.app')!.append(link);
				const start = performance.now();
				link.click();
				link.remove();
				for (;;) {
					await new Promise((next) => requestAnimationFrame(() => setTimeout(next)));
					const messages = [...document.querySelectorAll('.msgs-inner > [data-message]')];
					if (location.hash === href && messages.length >= least && !messages.some((item) => item.querySelector('.md:not([data-ready])'))) return Math.round(performance.now() - start);
				}
			},
			[`#/chat/${id}`, count] as const
		);
	const first = await time(long, 5);
	await page.waitForTimeout(1500);
	await time(short, 2);
	await page.waitForTimeout(500);
	const back = await time(long, 5);
	console.log(`[motion] a conversation of 40 messages: first opening ${first} ms, coming back ${back} ms`);
	// On a quiet computer both are far below. The limits leave room for a computer that runs other work, and stay under the times
	// of the previous UI on the same one (980 to 1230 ms, and 500 to 740 ms).
	expect(first).toBeLessThan(900);
	expect(back).toBeLessThan(400);
});
