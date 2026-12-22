import { describe, expect, it } from 'vitest';
import type { RuntimeModel } from '../../src/lib/api/types';
import { activeModel, type ActiveInput } from '../../src/lib/features/chat/active-model';

function row(id: string, value: string, last = false): RuntimeModel {
	return { id, status: { value }, ...(last ? { sparkmoe: { last_loaded: true } } : {}) } as RuntimeModel;
}

function active(input: Partial<ActiveInput>) {
	return activeModel({ known: true, models: [], asked: '', chosen: '', conversation: '', helper: '', reloading: '', ...input });
}

describe('the model that answers', () => {
	it('is never guessed before the engine told what runs', () => {
		expect(active({ known: false, chosen: 'a', conversation: 'a' })).toEqual({ id: '', state: 'unknown' });
	});

	it('is none when nothing is loaded, whatever the conversation or the last choice says', () => {
		const models = [row('a', 'unloaded', true), row('b', 'unloaded')];
		expect(active({ models, chosen: 'a', conversation: 'b' })).toEqual({ id: '', state: 'none' });
	});

	it('is the loaded model, not the one that wrote the conversation', () => {
		const models = [row('a', 'unloaded'), row('b', 'loaded')];
		expect(active({ models, conversation: 'a', chosen: 'a' })).toEqual({ id: 'b', state: 'loaded' });
	});

	it('is the model that was just asked for, and a model that loads shows as loading', () => {
		expect(active({ models: [row('b', 'loaded')], asked: 'a' })).toEqual({ id: 'a', state: 'loading' });
		expect(active({ models: [row('a', 'loading')] })).toEqual({ id: 'a', state: 'loading' });
		expect(active({ models: [row('a', 'unloaded')], reloading: 'a' })).toEqual({ id: 'a', state: 'loading' });
	});

	it('with several loaded models: the choice of this window, then the conversation, then the last one that loaded', () => {
		const models = [row('a', 'loaded'), row('b', 'loaded'), row('c', 'loaded', true)];
		expect(active({ models, chosen: 'b', conversation: 'a' }).id).toBe('b');
		expect(active({ models, chosen: 'gone', conversation: 'a' }).id).toBe('a');
		expect(active({ models }).id).toBe('c');
	});

	it('is the helper model only when the user chose it, or when nothing else runs', () => {
		const models = [row('small', 'loaded', true), row('a', 'loading')];
		expect(active({ models, helper: 'small' })).toEqual({ id: 'a', state: 'loading' });
		expect(active({ models, helper: 'small', chosen: 'small' }).id).toBe('small');
		expect(active({ models: [row('small', 'sleeping')], helper: 'small' })).toEqual({ id: 'small', state: 'loaded' });
	});
});
