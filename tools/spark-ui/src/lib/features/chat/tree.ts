// The messages of a conversation form a tree: editing a message or asking for a new answer adds a sibling,
// and the conversation shows one path from the first message to the current leaf (current).
import { spoken } from '$lib/features/voice/message';
import type { Attachment, ChatMessage, Conversation } from './types';

export function byId(messages: readonly ChatMessage[]): Map<string, ChatMessage> {
	return new Map(messages.map((message) => [message.id, message]));
}

// The messages from the first one to the given leaf, in order. A broken link ends the path there.
export function pathTo(messages: readonly ChatMessage[], leaf: string | null): ChatMessage[] {
	const index = byId(messages);
	const result: ChatMessage[] = [];
	const seen = new Set<string>();
	let at = leaf ? index.get(leaf) : undefined;
	while (at && !seen.has(at.id)) {
		seen.add(at.id);
		result.push(at);
		at = at.parent ? index.get(at.parent) : undefined;
	}
	return result.reverse();
}

// The newest leaf under a message: the last child at every step.
export function leafOf(messages: readonly ChatMessage[], id: string): string {
	const index = byId(messages);
	const seen = new Set<string>();
	let at = index.get(id);
	while (at && at.children.length > 0 && !seen.has(at.id)) {
		seen.add(at.id);
		const last = at.children[at.children.length - 1];
		const next = last ? index.get(last) : undefined;
		if (!next) break;
		at = next;
	}
	return at?.id ?? id;
}

// The versions of a message: its parent's children, or the first messages for a message without a parent.
export function siblingsOf(messages: readonly ChatMessage[], id: string): string[] {
	const message = messages.find((item) => item.id === id);
	if (!message) return [];
	if (message.parent === null) return messages.filter((item) => item.parent === null).map((item) => item.id);
	return messages.find((item) => item.id === message.parent)?.children ?? [];
}

// Adds a message under its parent and returns the new list. The parent's list of children gets the new id last.
export function appendMessage(messages: readonly ChatMessage[], message: ChatMessage): ChatMessage[] {
	const result = messages.map((item) => (item.id === message.parent ? { ...item, children: [...item.children, message.id] } : item));
	result.push({ ...message, children: [...message.children] });
	return result;
}

// The leaf to show after moving to the previous (-1) or next (+1) version of a message, or null at the ends.
export function switchVersion(messages: readonly ChatMessage[], id: string, step: -1 | 1): string | null {
	const siblings = siblingsOf(messages, id);
	const next = siblings[siblings.indexOf(id) + step];
	return next ? leafOf(messages, next) : null;
}

// Every message, each one before its answers, and one version with all that follows it before the next version.
export function readingOrder(messages: readonly ChatMessage[]): ChatMessage[] {
	const index = byId(messages);
	const seen = new Set<string>();
	const result: ChatMessage[] = [];
	const waiting = messages.filter((message) => message.parent === null).reverse();
	while (waiting.length > 0) {
		const message = waiting.pop();
		if (!message || seen.has(message.id)) continue;
		seen.add(message.id);
		result.push(message);
		for (const child of [...message.children].reverse()) {
			const next = index.get(child);
			if (next) waiting.push(next);
		}
	}
	return result;
}

export function newId(): string {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// The title from the first line of the first message: at most 60 characters, cut on a word when it can be.
export function titleFrom(text: string): string {
	const line = text.split(/\r?\n/).map((item) => item.trim()).find((item) => item.length > 0) ?? '';
	const clean = line.replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').trim();
	if (clean.length <= 60) return clean;
	const cut = clean.slice(0, 60);
	const space = cut.lastIndexOf(' ');
	return (space > 30 ? cut.slice(0, space) : cut) + '...';
}

// The words that name a conversation: the text of the first message, what was said in it, or the name of its file.
export function openingWords(text: string, extra: readonly Attachment[] | undefined): string {
	return text || spoken(extra) || extra?.[0]?.name || '';
}

// The path shown now.
export function currentPath(conversation: Pick<Conversation, 'messages' | 'current'>): ChatMessage[] {
	return pathTo(conversation.messages, conversation.current);
}
