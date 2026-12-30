// Wave UI-8: the speed budgets of the plan (chapter 10). The first view, the code it loads, a conversation of
// 500 messages, and an answer of 5,000 tokens. Edge runs against the test manager, so the numbers are of the UI only.
import { expect, test, type Page } from '@playwright/test';
import { openApp } from './helpers';

// The budgets. The numbers each run measured are printed, so a slow change shows before it fails.
// On a shared computer of GitHub it is 430 ms, and over a second when other work runs there.
const FIRST_VIEW_MS = process.env.CI ? 3000 : 1000;
const START_SCRIPT_BYTES = 900 * 1024;
const OPEN_LONG_MS = 1000;
const DRAWN_MESSAGES = 80;
// A fast scroll has a frame every 50 ms at least (20 frames a second), and an answer that streams has 40 a second. No single task
// blocks the window for more than 200 ms.
const FRAME_P95_MS = 50;
// The computers of GitHub are shared, have no graphics card and draw about 15 frames a second, so there only a much slower answer fails.
const STREAM_P95_MS = process.env.CI ? 250 : 25;
const LONG_TASK_MS = process.env.CI ? 1000 : 200;

const GB = 1024 ** 3;

function loaded() {
	return {
		models: { data: [{ id: 'qwen3-30b-a3b', status: { value: 'loaded' } }], stale: false },
		metrics: { models: { 'qwen3-30b-a3b': { generating: false, tokens_per_second: 3.1, engine: true } }, memory: { total_bytes: 16 * GB, available_bytes: 8 * GB } }
	};
}

function percentile(values: number[], fraction: number): number {
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
}

// Answers of different kinds: text, a list, code and a table, as a long conversation has.
function answerText(index: number, size = 1): string {
	const parts = [`Answer ${index}. The engine reads the experts it needs from the drive, and keeps the hot ones in memory, so a large model runs on a small computer.`];
	for (let round = 0; round < size; round++) {
		parts.push('- the first point, short\n- the second point, with **bold** text and `code`\n- the third point');
		if ((index + round) % 3 === 0) parts.push('```python\ndef total(values):\n    return sum(value * 2 for value in values if value > 0)\n```');
		if ((index + round) % 5 === 0) parts.push('| Part | Size |\n| --- | --- |\n| experts | 17 GB |\n| shared | 1.6 GB |');
		parts.push('תשובה בעברית עם מילים באנגלית (English words) ומספרים כמו 3.1 טוקנים בשנייה, כדי לבדוק כיוון מעורב.');
	}
	return parts.join('\n\n');
}

async function seedLong(page: Page, pairs: number): Promise<string> {
	const now = Date.now();
	const messages: Record<string, unknown>[] = [];
	for (let i = 0; i < pairs; i++) {
		messages.push({ id: `u${i}`, parent: i === 0 ? null : `a${i - 1}`, children: [`a${i}`], role: 'user', content: `Question ${i}: how does the cache of experts work?`, created_at: now - (pairs - i) * 60_000 });
		messages.push({ id: `a${i}`, parent: `u${i}`, children: i < pairs - 1 ? [`u${i + 1}`] : [], role: 'assistant', content: answerText(i), model: 'qwen3-30b-a3b', created_at: now - (pairs - i) * 60_000 + 1000, finish: 'stop', timings: { predicted_n: 120, predicted_per_second: 3.1 } });
	}
	const response = await page.request.post('/api/conversations', { data: { name: 'Long conversation', model: 'qwen3-30b-a3b', settings: {}, messages, current: `a${pairs - 1}` } });
	return ((await response.json()) as { id: string }).id;
}

// Records the gaps between frames and the long tasks until stop() is called in the page.
async function startWatch(page: Page): Promise<void> {
	await page.evaluate(() => {
		const watch = { gaps: [] as number[], tasks: [] as number[], running: true, observer: new PerformanceObserver(() => {}) };
		watch.observer = new PerformanceObserver((list) => watch.tasks.push(...list.getEntries().map((entry) => entry.duration)));
		watch.observer.observe({ type: 'longtask' });
		let last = performance.now();
		const tick = (now: number) => {
			watch.gaps.push(now - last);
			last = now;
			if (watch.running) requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
		(window as unknown as { __watch: typeof watch }).__watch = watch;
	});
}

async function stopWatch(page: Page): Promise<{ gaps: number[]; tasks: number[] }> {
	return page.evaluate(() => {
		const watch = (window as unknown as { __watch: { gaps: number[]; tasks: number[]; running: boolean; observer: PerformanceObserver } }).__watch;
		watch.running = false;
		watch.observer.disconnect();
		return { gaps: watch.gaps, tasks: watch.tasks };
	});
}

function report(name: string, values: Record<string, number>): void {
	console.log(`[perf] ${name}: ${Object.entries(values).map(([key, value]) => `${key} ${Math.round(value)}`).join(', ')}`);
}

test('the first view shows in less than a second and loads only the start of the app', async ({ page }) => {
	const scripts = new Map<string, Promise<string>>();
	page.on('response', (response) => {
		if (response.request().resourceType() === 'script') scripts.set(response.url(), response.text().catch(() => ''));
	});
	await openApp(page, 'chat');
	const ready = await page.evaluate(() => performance.getEntriesByName('spark:ready')[0]?.startTime ?? Number.POSITIVE_INFINITY);
	await page.waitForTimeout(500);
	const bodies = await Promise.all(scripts.values());
	const bytes = bodies.reduce((total, body) => total + body.length, 0);
	report('first view', { readyMs: ready, scriptKB: bytes / 1024, files: bodies.length });
	expect(ready).toBeLessThan(FIRST_VIEW_MS);
	expect(bytes).toBeLessThan(START_SCRIPT_BYTES);
	// The heavy libraries load only when a message needs them: diagrams, math, PDF files and Markdown with code colors.
	const libraries: [string, string][] = [
		['mermaid', 'flowchart-v2'],
		['katex', 'KaTeX parse error'],
		['pdf.js', 'InvalidPDFException'],
		['highlight.js', 'hljs-']
	];
	for (const [library, marker] of libraries) {
		expect(bodies.some((body) => body.includes(marker)), library).toBe(false);
	}
});

test('a conversation of 500 messages opens fast, draws only what is near the screen and scrolls smoothly', async ({ page }) => {
	test.setTimeout(120_000);
	await openApp(page, 'chat', { live: loaded() });
	const id = await seedLong(page, 250);
	const openMs = await page.evaluate(async (href) => {
		const started = performance.now();
		// A link in the app, as the list of conversations has. A hash set by hand would load the page again.
		const link = document.createElement('a');
		link.href = href;
		document.querySelector('.app')?.append(link);
		link.click();
		link.remove();
		await new Promise<void>((resolve) => {
			const check = () => (document.querySelector('[data-message="a249"] .md p') ? resolve() : requestAnimationFrame(check));
			check();
		});
		return performance.now() - started;
	}, `#/chat/${id}`);
	const drawn = await page.locator('.msgs-inner > [data-message]').count();
	// The end of the conversation is on the screen.
	await expect(page.locator('[data-message="a249"]')).toBeInViewport();

	await startWatch(page);
	const reachedTop = await page.evaluate(async () => {
		const box = document.querySelector<HTMLElement>('.msgs');
		if (!box) return false;
		for (let step = 0; step < 4000; step++) {
			if (box.scrollTop <= 0 && document.querySelector('[data-message="u0"]')) return true;
			box.scrollTop -= 300;
			await new Promise((resolve) => requestAnimationFrame(resolve));
		}
		return false;
	});
	const scroll = await stopWatch(page);
	report('500 messages', { openMs, drawn, frameP95: percentile(scroll.gaps, 0.95), frameMax: Math.max(...scroll.gaps), longTaskMax: Math.max(0, ...scroll.tasks), frames: scroll.gaps.length });
	expect(openMs).toBeLessThan(OPEN_LONG_MS);
	expect(drawn).toBeLessThan(DRAWN_MESSAGES);
	expect(reachedTop).toBe(true);
	await expect(page.locator('[data-message="u0"]')).toBeInViewport();
	expect(percentile(scroll.gaps, 0.95)).toBeLessThan(FRAME_P95_MS);
	expect(Math.max(0, ...scroll.tasks)).toBeLessThan(LONG_TASK_MS);

	// In the middle of the conversation the text stays in place while the heights of new messages arrive.
	await page.evaluate(() => {
		const box = document.querySelector<HTMLElement>('.msgs');
		if (box) box.scrollTop = box.scrollHeight / 2;
	});
	await page.waitForTimeout(300);
	const before = await page.evaluate(() => {
		const box = document.querySelector<HTMLElement>('.msgs');
		const top = box?.getBoundingClientRect().top ?? 0;
		const item = [...document.querySelectorAll<HTMLElement>('.msgs-inner > [data-message]')].find((element) => element.getBoundingClientRect().top > top);
		return { id: item?.dataset.message ?? '', top: item?.getBoundingClientRect().top ?? 0 };
	});
	await page.waitForTimeout(500);
	const after = await page.locator(`[data-message="${before.id}"]`).evaluate((element) => element.getBoundingClientRect().top);
	expect(Math.abs(after - before.top)).toBeLessThan(2);
});

test('an answer of 5,000 tokens streams without blocking the window', async ({ page }) => {
	// The test engine waits a timer between pieces, about 8 ms on Windows: the answer takes 40 to 60 seconds.
	test.setTimeout(240_000);
	const parts: string[] = [];
	for (let index = 0; parts.join('\n\n').length < 20_000; index++) parts.push(answerText(index, 1));
	const reply = parts.join('\n\n') + '\n\nEND-OF-ANSWER';
	// The test engine sends 4 characters a piece: about 5,000 pieces, as many as the tokens of a long answer.
	await openApp(page, 'chat', { live: loaded() });
	await page.request.post('/api/test/chat', { data: { reply, chunk: 4, delayMs: 1 } });
	const composer = page.getByRole('textbox', { name: /^(הודעה|Message)$/ });
	await composer.fill('A long answer, please');
	await startWatch(page);
	const started = Date.now();
	await composer.press('Enter');
	await expect(page.locator('.msg-ai').last()).toContainText('END-OF-ANSWER', { timeout: 180_000 });
	// The answer is done: the last full drawing of the text is in the measure too.
	await expect(page.locator('.msg-ai.streaming')).toHaveCount(0);
	await page.waitForTimeout(300);
	const streamMs = Date.now() - started;
	const result = await stopWatch(page);
	report('5000 tokens', { streamMs, frameP95: percentile(result.gaps, 0.95), frameMax: Math.max(...result.gaps), longTaskMax: Math.max(0, ...result.tasks), longTasks: result.tasks.length, frames: result.gaps.length });
	expect(percentile(result.gaps, 0.95)).toBeLessThan(STREAM_P95_MS);
	expect(Math.max(0, ...result.tasks)).toBeLessThan(LONG_TASK_MS);
});
