// What the message box offers while typing: prompts of the library and of MCP servers after "/", and files of the working
// folder after "@".
import type { McpPrompt, McpServer } from '$lib/features/tools/types';

export interface Trigger {
	kind: 'prompt' | 'file';
	query: string;
	// Where the sign and the words after it are in the text.
	from: number;
	to: number;
}

// "/" counts only when it is the whole text, as in an address or a date it means something else. "@" counts after a space or
// at the start, up to the cursor.
export function triggerAt(text: string, caret: number): Trigger | null {
	if (/^\/[^\s/]*$/.test(text)) return { kind: 'prompt', query: text.slice(1), from: 0, to: text.length };
	const match = /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));
	if (!match) return null;
	const query = match[2] ?? '';
	return { kind: 'file', query, from: caret - query.length - 1, to: caret };
}

export interface ServerPrompt {
	server: McpServer;
	prompt: McpPrompt;
}

// The prompts whose name starts with the words, then the ones that have a word that does.
export function findPrompts(servers: readonly McpServer[], query: string): ServerPrompt[] {
	const wanted = query.toLowerCase();
	const all = servers.filter((server) => server.status === 'connected').flatMap((server) => (server.prompts ?? []).map((prompt) => ({ server, prompt })));
	const byName = ({ prompt }: ServerPrompt) => prompt.name.toLowerCase().startsWith(wanted);
	const byWord = ({ prompt }: ServerPrompt) => `${prompt.name} ${prompt.title ?? ''}`.toLowerCase().split(/[\s_./-]+/).some((word) => word.startsWith(wanted));
	return [...all.filter(byName), ...all.filter((item) => !byName(item) && byWord(item))];
}

// The rows of a short menu. The prompts of the library come first, and up to two rows stay for the ones of MCP servers.
export function shareRows<Own, Server>(own: readonly Own[], server: readonly Server[], rows: number): { own: Own[]; server: Server[] } {
	const first = own.slice(0, rows - Math.min(2, server.length));
	return { own: first, server: server.slice(0, rows - first.length) };
}

// Puts a text in place of the sign, with one space after it. Returns the new text and where the cursor goes.
export function replaceTrigger(text: string, trigger: Trigger, value: string): { text: string; caret: number } {
	const after = text.slice(trigger.to).replace(/^ /, '');
	const before = `${text.slice(0, trigger.from)}${value} `;
	return { text: before + after, caret: before.length };
}
