// The search inside one conversation, after a result of the search window was opened: which messages have the words, and
// which one shows now.
import { foldSearch } from './search';
import { readingOrder } from './tree';
import type { ChatMessage } from './types';

// The messages with the words in their text, in a voice message or in the name of an attached file, in reading order. A message counts once.
export function messagesWith(messages: readonly ChatMessage[], query: string): string[] {
	const needle = foldSearch(query.trim());
	if (!needle) return [];
	const has = (message: ChatMessage) => [message.content, ...(message.extra ?? []).flatMap((file) => [file.name, file.transcript ?? ''])].some((text) => foldSearch(text).includes(needle));
	return readingOrder(messages).filter((message) => message.role !== 'system' && has(message)).map((message) => message.id);
}

export class FindState {
	conversation = $state('');
	query = $state('');
	message = $state('');
	// Grows with every move, so the same message can be scrolled to again.
	moves = $state(0);
	// Grows when a result of the search window opens, so the bar takes the focus.
	opens = $state(0);

	open(conversation: string, query: string, message: string): void {
		this.conversation = conversation;
		this.query = query.trim();
		this.opens += 1;
		this.show(message);
	}

	show(message: string): void {
		this.message = message;
		this.moves += 1;
	}

	close(): void {
		this.conversation = this.query = this.message = '';
	}
}
