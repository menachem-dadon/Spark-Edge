// A one-time import of the conversations of the old UI, kept in this browser (IndexedDB "LlamaUi"), to the
// manager. The old database is only read: nothing in it changes, so the old UI keeps working with it.
import { leafOf } from './tree';
import type { Attachment, ChatMessage, Conversation } from './types';

export const OLD_DATABASE = 'LlamaUi';
export const OLD_SETTINGS_KEY = 'LlamaUi.config';

export interface OldConversation {
	id: string;
	name?: string;
	lastModified?: number;
	currNode?: string | null;
	pinned?: boolean;
	thinkingEnabled?: boolean;
	reasoningEffort?: string;
	forkedFromConversationId?: string;
}

export interface OldMessage {
	id: string;
	convId: string;
	type?: string;
	timestamp?: number;
	role: string;
	content?: string;
	parent?: string | null;
	children?: string[];
	reasoningContent?: string;
	thinking?: string;
	toolCalls?: string;
	toolCallId?: string;
	completionId?: string;
	extra?: Record<string, unknown>[];
	timings?: Record<string, number>;
	model?: string;
}

// A file of an old message that has to be stored on the manager first.
export interface PendingFile {
	message: string;
	index: number;
	page?: number;
	name: string;
	mime: string;
	dataUrl: string;
}

export interface MappedConversation {
	conversation: Omit<Conversation, 'revision'>;
	files: PendingFile[];
}

const roles = new Set(['system', 'user', 'assistant', 'tool']);

function text(value: unknown): string {
	return typeof value === 'string' ? value : '';
}

function mimeOf(dataUrl: string, fallback: string): string {
	const match = /^data:([^;,]+)[;,]/.exec(dataUrl);
	return match?.[1] ?? fallback;
}

function asDataUrl(data: string, mime: string): string {
	return data.startsWith('data:') ? data : `data:${mime};base64,${data}`;
}

// One old conversation in the shape of the manager, and the files it still needs to store.
export function mapConversation(old: OldConversation, oldMessages: readonly OldMessage[]): MappedConversation {
	const roots = new Set(oldMessages.filter((message) => message.type === 'root').map((message) => message.id));
	const kept = oldMessages.filter((message) => !roots.has(message.id) && roles.has(message.role));
	const ids = new Set(kept.map((message) => message.id));
	const files: PendingFile[] = [];
	const messages: ChatMessage[] = kept.map((message) => {
		const extra: Attachment[] = [];
		for (const item of message.extra ?? []) {
			const type = text(item.type);
			const name = text(item.name) || 'file';
			const size = typeof item.size === 'number' ? item.size : undefined;
			if (type === 'TEXT' || type === 'context' || type === 'MCP_PROMPT' || type === 'MCP_RESOURCE') {
				extra.push({ type: 'text', name, size, text: text(item.content) });
			} else if (type === 'IMAGE' && text(item.base64Url)) {
				const dataUrl = text(item.base64Url);
				files.push({ message: message.id, index: extra.length, name, mime: mimeOf(dataUrl, 'image/png'), dataUrl });
				extra.push({ type: 'image', name, size, mime: mimeOf(dataUrl, 'image/png') });
			} else if ((type === 'AUDIO' || type === 'VIDEO') && text(item.base64Data)) {
				const mime = text(item.mimeType) || (type === 'AUDIO' ? 'audio/wav' : 'video/mp4');
				files.push({ message: message.id, index: extra.length, name, mime, dataUrl: asDataUrl(text(item.base64Data), mime) });
				extra.push({ type: type === 'AUDIO' ? 'audio' : 'video', name, size, mime });
			} else if (type === 'PDF') {
				const index = extra.length;
				if (text(item.base64Data)) files.push({ message: message.id, index, name, mime: 'application/pdf', dataUrl: asDataUrl(text(item.base64Data), 'application/pdf') });
				const pages = item.processedAsImages === true && Array.isArray(item.images) ? (item.images as unknown[]).filter((page): page is string => typeof page === 'string') : [];
				pages.forEach((page, number) => files.push({ message: message.id, index, page: number, name: `${name} ${number + 1}`, mime: mimeOf(page, 'image/png'), dataUrl: page }));
				extra.push({ type: 'pdf', name, size, mime: 'application/pdf', text: text(item.content), ...(pages.length ? { pages: [] } : {}) });
			}
		}
		let toolCalls: ChatMessage['tool_calls'];
		try {
			const parsed: unknown = message.toolCalls ? JSON.parse(message.toolCalls) : undefined;
			if (Array.isArray(parsed) && parsed.length > 0) toolCalls = parsed as ChatMessage['tool_calls'];
		} catch {
			toolCalls = undefined;
		}
		const parent = message.parent && ids.has(message.parent) ? message.parent : null;
		const result: ChatMessage = {
			id: message.id,
			parent,
			children: (message.children ?? []).filter((child) => ids.has(child)),
			role: message.role as ChatMessage['role'],
			content: text(message.content),
			created_at: message.timestamp ?? old.lastModified ?? Date.now()
		};
		const reasoning = text(message.reasoningContent) || text(message.thinking);
		if (reasoning) result.reasoning = reasoning;
		if (extra.length) result.extra = extra;
		if (message.model) result.model = message.model;
		if (message.timings) result.timings = { ...message.timings };
		if (message.completionId) result.completion_id = message.completionId;
		if (toolCalls) result.tool_calls = toolCalls;
		if (message.toolCallId) result.tool_call_id = message.toolCallId;
		return result;
	});
	// A child that lost its old parent link is listed under its new parent, so the tree stays whole.
	for (const message of messages) {
		if (!message.parent) continue;
		const parent = messages.find((item) => item.id === message.parent);
		if (parent && !parent.children.includes(message.id)) parent.children.push(message.id);
	}
	const first = messages.find((message) => message.parent === null);
	const current = old.currNode && ids.has(old.currNode) ? old.currNode : first ? leafOf(messages, first.id) : null;
	const settings: Record<string, unknown> = {};
	if (old.thinkingEnabled === false) settings.reasoning = 'off';
	else if (['low', 'medium', 'high', 'max'].includes(old.reasoningEffort ?? '')) settings.reasoning = old.reasoningEffort;
	const created = messages.reduce((min, message) => Math.min(min, message.created_at), old.lastModified ?? Date.now());
	const conversation: Omit<Conversation, 'revision'> = {
		id: old.id,
		name: old.name ?? '',
		created_at: created,
		updated_at: old.lastModified ?? created,
		pinned: old.pinned === true,
		model: [...messages].reverse().find((message) => message.role === 'assistant' && message.model)?.model ?? '',
		settings,
		current,
		messages
	};
	if (old.forkedFromConversationId) conversation.forked_from = old.forkedFromConversationId;
	return { conversation, files };
}

// Puts the ids of the stored files in their places in the messages.
export function placeFiles(conversation: Omit<Conversation, 'revision'>, files: readonly PendingFile[], ids: readonly string[]): void {
	files.forEach((file, position) => {
		const id = ids[position];
		const item = conversation.messages.find((message) => message.id === file.message)?.extra?.[file.index];
		if (!item || !id) return;
		if (file.page === undefined) item.attachment = id;
		else (item.pages ??= [])[file.page] = id;
	});
}

export interface OldData {
	conversations: OldConversation[];
	messages: OldMessage[];
}

// Reads the old database without creating or changing it. null when this browser never had the old UI.
export async function readOldDatabase(factory: IDBFactory = indexedDB): Promise<OldData | null> {
	if (typeof factory.databases === 'function') {
		const names = await factory.databases();
		if (!names.some((item) => item.name === OLD_DATABASE)) return null;
	}
	const db = await new Promise<IDBDatabase | null>((resolve, reject) => {
		const request = factory.open(OLD_DATABASE);
		request.onupgradeneeded = (event) => {
			// The database did not exist: stop, so this read does not create it.
			if (event.oldVersion === 0) request.transaction?.abort();
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => resolve(null);
		request.onblocked = () => reject(new Error('blocked'));
	});
	if (!db) return null;
	try {
		if (!db.objectStoreNames.contains('conversations') || !db.objectStoreNames.contains('messages')) return null;
		const all = <T>(store: string) =>
			new Promise<T[]>((resolve, reject) => {
				const request = db.transaction(store, 'readonly').objectStore(store).getAll();
				request.onsuccess = () => resolve(request.result as T[]);
				request.onerror = () => reject(request.error);
			});
		return { conversations: await all<OldConversation>('conversations'), messages: await all<OldMessage>('messages') };
	} finally {
		db.close();
	}
}

// The number of real messages (without the hidden root of each old conversation).
// A data URL as a file. fetch() cannot read data URLs here: the page may only connect to its own server.
export function blobOf(dataUrl: string): Blob {
	const comma = dataUrl.indexOf(',');
	const head = comma < 0 ? '' : dataUrl.slice(0, comma);
	const body = comma < 0 ? dataUrl : dataUrl.slice(comma + 1);
	const mime = /^data:([^;,]+)/.exec(head)?.[1] ?? 'application/octet-stream';
	if (!head.includes(';base64')) return new Blob([decodeURIComponent(body)], { type: mime });
	const binary = atob(body.replace(/\s+/g, ''));
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
	return new Blob([bytes], { type: mime });
}

export function countOldMessages(messages: readonly OldMessage[]): number {
	return messages.filter((message) => message.type !== 'root' && roles.has(message.role)).length;
}
