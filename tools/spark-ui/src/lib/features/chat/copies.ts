// A conversation made from another one: a whole copy, or a branch that ends at one answer.
import { COMPARE_KEY, readComparison } from './comparison';
import { newId, pathTo } from './tree';
import type { ChatMessage, Conversation } from './types';

export type NewConversation = Pick<Conversation, 'name' | 'model' | 'settings' | 'messages' | 'current'> & Partial<Pick<Conversation, 'forked_from' | 'project'>>;

// The messages get new ids, so an action on a message of one conversation never reaches the other one. A summary goes with the
// last message that it covers.
function withNewIds(messages: readonly ChatMessage[]): { messages: ChatMessage[]; ids: Map<string, string> } {
	const ids = new Map(messages.map((message) => [message.id, newId()]));
	const renamed = messages.map((message) => ({
		...message,
		id: ids.get(message.id) ?? newId(),
		parent: message.parent ? (ids.get(message.parent) ?? null) : null,
		children: message.children.flatMap((child) => ids.get(child) ?? []),
		...(message.compact ? { compact: { ...message.compact, seen: ids.get(message.compact.seen) ?? '' } } : {})
	}));
	return { messages: renamed, ids };
}

// Everything in the conversation, with all the versions of its messages.
export function copyOf(source: Conversation, name: string): NewConversation {
	const { messages, ids } = withNewIds(source.messages);
	const comparison = readComparison(source.settings);
	return {
		name,
		model: source.model,
		settings: comparison ? { ...source.settings, [COMPARE_KEY]: { ...comparison, answers: comparison.answers.map((id) => ids.get(id) ?? '') } } : source.settings,
		messages,
		current: source.current ? (ids.get(source.current) ?? null) : null,
		...(source.forked_from ? { forked_from: source.forked_from } : {}),
		...(source.project ? { project: source.project } : {})
	};
}

// The messages from the first one to the last message of an answer, in the versions that led to it.
export function branchOf(source: Conversation, last: string, name: string): NewConversation {
	const { messages, ids } = withNewIds(pathTo(source.messages, last));
	return { name, model: source.model, settings: source.settings, messages, current: ids.get(last) ?? null, forked_from: source.id, ...(source.project ? { project: source.project } : {}) };
}
