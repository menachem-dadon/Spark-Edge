// Shared by the tests of wave UI-11, part 2: conversations and projects that are there before the page opens, and what was sent.
import { expect, type Page } from '@playwright/test';
import { go, openApp, type OpenOptions } from './helpers';

export const loaded = { models: { data: [{ id: 'qwen3-30b-a3b', status: { value: 'loaded' } }, { id: 'gemma-3-12b', status: { value: 'unloaded' } }], stale: false } };
export const composer = (page: Page) => page.locator('[data-composer]');
export const toast = (page: Page) => page.locator('.toast:not([inert])');
export const row = (page: Page, name: string) => page.locator('.conv-row').filter({ hasText: name });
export const note = (page: Page) => page.locator('.compact-note');

export interface StoredMessage {
	id: string;
	role: string;
	content: string;
	compact?: { summary: string; before?: number; after?: number };
	finish?: string;
	error?: string;
	[key: string]: unknown;
}

export interface Sent {
	body: { messages: { role: string; content: string }[]; model?: string; max_tokens?: number; n_predict?: number };
	refused?: boolean;
}

// Every request that writes. After an answer the window also asks the engine to read ahead (n_predict 0).
export async function state(page: Page) {
	const value = (await (await page.request.get('/api/test/chat')).json()) as { requests: Sent[]; conversations: { id: string; name: string; project?: string; model: string; messages: StoredMessage[] }[] };
	return { ...value, requests: value.requests.filter(({ body }) => body.n_predict !== 0) };
}

export const isSummary = ({ body }: Sent) => JSON.stringify(body.messages.at(-1)?.content).includes('Return ONLY the summary');

export async function script(page: Page, values: Record<string, unknown>): Promise<void> {
	await page.request.post('/api/test/chat', { data: { delayMs: 5, ...values } });
}

// A chain of messages: a question, an answer, a question...
export async function store(page: Page, name: string, texts: readonly string[], extra: Record<string, unknown> = {}): Promise<string> {
	const messages = texts.map((content, index) => ({
		id: `m${index}`,
		parent: index ? `m${index - 1}` : null,
		children: index < texts.length - 1 ? [`m${index + 1}`] : [],
		role: index % 2 ? 'assistant' : 'user',
		content,
		created_at: 1000 + index,
		...(index % 2 ? { model: 'qwen3-30b-a3b', finish: 'stop' } : {})
	}));
	const response = await page.request.post('/api/conversations', { data: { name, model: 'qwen3-30b-a3b', settings: {}, messages, current: messages.at(-1)?.id, ...extra } });
	expect(response.ok()).toBe(true);
	return ((await response.json()) as { id: string }).id;
}

export interface TestProject {
	id: string;
	name: string;
	instructions: string;
	model: string;
	revision: number;
	files: { id: string; name: string; text?: string }[];
}

export async function addProject(page: Page, name: string, extra: Record<string, unknown> = {}): Promise<string> {
	return ((await (await page.request.post('/api/projects', { data: { name, ...extra } })).json()) as TestProject).id;
}

export async function projects(page: Page): Promise<TestProject[]> {
	return ((await (await page.request.get('/api/projects')).json()) as { projects: TestProject[] }).projects;
}

export async function open(page: Page, options: OpenOptions = {}): Promise<void> {
	await openApp(page, 'chat', { live: loaded, ...options });
}

// A project with its screen open.
export async function openProject(page: Page, name: string, extra: Record<string, unknown> = {}): Promise<string> {
	const id = await addProject(page, name, extra);
	await expect(page.locator(`[data-project="${id}"]`)).toBeVisible();
	await go(page, `chat/project/${id}`);
	await expect(page.locator(`[data-project-view="${id}"]`)).toBeVisible();
	return id;
}

export async function menuOf(page: Page, name: string): Promise<void> {
	await row(page, name).hover();
	await row(page, name).getByRole('button', { name: /פעולות על/ }).click();
}

export async function ask(page: Page, text: string): Promise<void> {
	await composer(page).fill(text);
	await composer(page).press('Enter');
}
