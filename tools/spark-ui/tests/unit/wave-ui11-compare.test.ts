// Wave UI-11, part 4: what a conversation keeps about a comparison, its copies, and its file.
import { describe, expect, it } from 'vitest';
import { readComparison } from '$lib/features/chat/comparison';
import { branchOf, copyOf } from '$lib/features/chat/copies';
import { applyEvent, newRunning } from '$lib/features/chat/running';
import type { ChatMessage, Conversation } from '$lib/features/chat/types';
import { describe as describeFile, type ExportWords } from '$lib/features/export/document';

function message(id: string, parent: string | null, content: string, model = ''): ChatMessage {
	return { id, parent, children: [], role: model ? 'assistant' : 'user', content, created_at: 1, ...(model ? { model, finish: 'stop' as const } : {}) };
}

// One question with two answers, and a second question in the branch of each model.
function comparison(): Conversation {
	const messages = [message('q', null, 'one'), message('a', 'q', 'A one', 'a.gguf'), message('b', 'q', 'B one', 'b.gguf'), message('qa', 'a', 'two'), message('a2', 'qa', 'A two', 'a.gguf'), message('qb', 'b', 'two'), message('b2', 'qb', 'B two', 'b.gguf')];
	for (const item of messages) item.children = messages.filter((child) => child.parent === item.id).map((child) => child.id);
	return { id: 'c1', name: 'Test', created_at: 1, updated_at: 2, pinned: false, model: 'a.gguf', settings: { compare: { models: ['a.gguf', 'b.gguf'], answers: ['a2', 'b2'] } }, messages, current: 'a2', revision: 1 } as Conversation;
}

describe('the settings of a comparison', () => {
	it('reads two models, and ignores anything else', () => {
		expect(readComparison(comparison().settings)).toEqual({ models: ['a.gguf', 'b.gguf'], answers: ['a2', 'b2'] });
		expect(readComparison({ compare: { models: ['a', 'b'] } })).toEqual({ models: ['a', 'b'], answers: ['', ''] });
		for (const value of [undefined, null, true, 'a', {}, { models: ['a'] }, { models: ['a', 1] }]) expect(readComparison({ compare: value })).toBeNull();
	});
});

describe('copies', () => {
	it('a copy keeps both branches under its own ids', () => {
		const copy = copyOf(comparison(), 'Copy');
		const saved = readComparison(copy.settings)!;
		expect(saved.models).toEqual(['a.gguf', 'b.gguf']);
		expect(saved.answers.map((id) => copy.messages.find((item) => item.id === id)?.content)).toEqual(['A two', 'B two']);
		expect(saved.answers).not.toContain('a2');
	});

	it('a branch has only the messages of one model', () => {
		expect(branchOf(comparison(), 'b2', 'B').messages.map((item) => item.content)).toEqual(['one', 'B one', 'two', 'B two']);
	});
});

describe('the file of a comparison', () => {
	const words: ExportWords = { locale: 'en', dir: 'ltr', you: 'You', answer: 'Answer', untitled: 'Untitled', thinking: 'Thinking', files: 'Files', about: (_, models) => models, model: (id) => id.replace('.gguf', ''), engine: () => '' };
	const options = { direction: 'auto' as const, engine: false, thinking: false, files: true };

	it('has each question once, with the two answers after it', () => {
		const file = describeFile(comparison(), options, words);
		expect(file.parts.map((part) => [part.name, part.text])).toEqual([['You', 'one'], ['a', 'A one'], ['b', 'B one'], ['You', 'two'], ['a', 'A two'], ['b', 'B two']]);
		expect(file.about).toBe('a, b');
	});

	it('any other conversation is as before', () => {
		const conversation = { ...comparison(), settings: {} };
		expect(describeFile(conversation, options, words).parts.map((part) => part.text)).toEqual(['one', 'A one', 'two', 'A two']);
	});
});

describe('the events of an answer', () => {
	it('go into the message, and an error comes back to the caller', () => {
		const answer = message('x', null, '', 'a.gguf');
		const running = newRunning({ message: 'x', model: 'a.gguf' });
		expect(applyEvent(answer, running, { type: 'progress', processed: 60, total: 110, cache: 10 } as never)).toBeNull();
		expect([running.phase, running.done, running.total, running.progress]).toEqual(['reading', 50, 100, 0.5]);
		applyEvent(answer, running, { type: 'delta', content: '', reasoning: 'hm', toolCalls: [] } as never);
		expect(running.phase).toBe('thinking');
		applyEvent(answer, running, { type: 'delta', content: 'Hi', reasoning: '', toolCalls: [] } as never);
		expect([running.phase, running.tokens, answer.content, answer.reasoning]).toEqual(['writing', 2, 'Hi', 'hm']);
		expect(answer.first_token_ms).toBeGreaterThanOrEqual(0);
		expect(applyEvent(answer, running, { type: 'error', message: 'Broken', code: 'SE-ENGINE-ERROR' } as never)).toMatchObject({ message: 'Broken', code: 'SE-ENGINE-ERROR' });
	});
});
