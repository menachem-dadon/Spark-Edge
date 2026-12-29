// Shared by the tests of wave UI-5: an MCP server to work with, scripted answers with tool calls, and what was sent.
import { expect, type Page } from '@playwright/test';
import { openApp, type OpenOptions } from './helpers';

export const composer = (page: Page) => page.getByRole('textbox', { name: /^(הודעה|Message)$/ });
export const answers = (page: Page) => page.locator('.msg-ai');
export const cards = (page: Page) => page.locator('[data-call]');
export const toast = (page: Page) => page.locator('.toast:not([inert])');
export const sendButton = (page: Page) => page.locator('.send-btn');

export const loaded = { models: { data: [{ id: 'qwen3-30b-a3b', status: { value: 'loaded' } }, { id: 'gemma-3-12b', status: { value: 'unloaded' } }], stale: false } };

// A server with one tool that only reads, one that changes files and one whose effect is not known.
export const filesServer = {
	name: 'filesystem',
	command: 'npx -y @modelcontextprotocol/server-filesystem D:\\Projects',
	tools: [
		{ name: 'list_directory', title: 'List a folder', description: 'Lists a folder', kind: 'read', permission: 'always', row_param: '' },
		{ name: 'move_file', title: 'Move a file', description: 'Moves a file', kind: 'files', permission: 'ask', row_param: 'path' },
		{ name: 'notify', title: '', description: 'Says something', kind: 'unknown', permission: 'ask', row_param: '' }
	],
	resources: [{ uri: 'file:///D:/Projects/README.md', name: 'README.md', mimeType: 'text/markdown', size: 1200 }],
	templates: [{ uriTemplate: 'file:///{path}', name: 'Any file' }],
	prompts: [
		{ name: 'summary', title: 'Summary', description: 'Sums up a text' },
		{ name: 'review', title: 'Review', description: 'Reviews a file', arguments: [{ name: 'file', description: 'Which file', required: true }, { name: 'tone' }] }
	]
};

export interface Setup extends OpenOptions {
	servers?: unknown[];
	results?: Record<string, unknown>;
	// The saved settings of the tools.
	tools?: Record<string, unknown>;
	fresh?: boolean;
}

// Opens a screen after the servers and the tool settings are in the manager.
export async function open(page: Page, route: string, { servers = [filesServer], results = {}, tools, fresh = false, ...options }: Setup = {}): Promise<void> {
	await openApp(page, 'gallery', { level: 'advanced', live: loaded, ...options });
	const chosen = fresh ? tools ?? {} : {
		...tools,
		builtin: { computer: true, conversations: true, javascript: 'always', math: true, ...tools?.builtin as object },
		folder: { enabled: true, read: true, ...tools?.folder as object },
		behavior: { mcp: true, ...tools?.behavior as object }
	};
	await page.request.post('/api/ui-preferences', { data: { values: { tools: chosen } } });
	await page.request.post('/api/test/tools', { data: { servers, results } });
	await page.evaluate((value) => (location.hash = value), `#/${route}`);
	await expect(route.startsWith('chat') ? composer(page) : page.locator('main h1:visible').first()).toBeVisible();
}

export interface Turn {
	calls?: { name: string; arguments?: unknown }[];
	reply?: string;
	reasoning?: string;
}

// What the model answers next, one item for each request.
export async function turns(page: Page, ...list: Turn[]): Promise<void> {
	await page.request.post('/api/test/chat', { data: { delayMs: 5, turns: list } });
}

export async function send(page: Page, text: string): Promise<void> {
	await composer(page).fill(text);
	await composer(page).press('Enter');
}

interface Sent {
	body: {
		messages: { role: string; content: unknown; tool_calls?: { id: string; function: { name: string; arguments: string } }[]; tool_call_id?: string }[];
		tools?: { function: { name: string } }[];
		tool_choice?: string;
		stream?: boolean;
		model?: string;
		n_predict?: number;
	};
	background?: boolean;
}

interface StoredConversation {
	id: string;
	name: string;
	settings: Record<string, unknown>;
	messages: { role: string; content: string; extra?: { name: string; attachment?: string }[] }[];
}

// The requests are the ones that write: after an answer the window also asks the engine to read ahead (n_predict 0).
export async function chatState(page: Page): Promise<{ requests: Sent[]; conversations: StoredConversation[] }> {
	const state = (await (await page.request.get('/api/test/chat')).json()) as { requests: Sent[]; conversations: StoredConversation[] };
	return { ...state, requests: state.requests.filter(({ body }) => body.n_predict !== 0) };
}

export interface ToolState {
	calls: { name: string; arguments: Record<string, unknown>; approved: boolean; ended: string }[];
	servers: { id: string; name: string; kind: string; enabled: boolean; command?: string; url?: string; tools: { name: string; permission: string }[]; headers?: string[]; environment?: string[] }[];
}

export async function toolState(page: Page): Promise<ToolState> {
	return (await (await page.request.get('/api/test/tools')).json()) as ToolState;
}
