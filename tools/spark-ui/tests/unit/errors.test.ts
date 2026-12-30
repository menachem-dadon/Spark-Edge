import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ApiError, errorFromBody } from '$lib/api/client';
import { codeMessage, describeError, errorText } from '$lib/api/errors';
import { SwapAsk, swapQuestion } from '$lib/features/models/swap.svelte';
import { formatBytes, formatGigabytes, formatRate } from '$lib/format';
import { translateParts } from '$lib/i18n';

const catalog = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'sparkmoe', 'errors.json'), 'utf8')) as Record<string, { he: string; en: string }>;

describe('manager errors', () => {
	it('reads both error shapes of the manager', () => {
		const plain = errorFromBody(400, { error: 'Unknown application setting.' }, 'Bad Request');
		expect([plain.status, plain.message, plain.code]).toEqual([400, 'Unknown application setting.', undefined]);
		const api = errorFromBody(503, { error: { message: 'Too many windows', spark_edge_code: 'SE-BUSY-EVENTS' } }, 'x');
		expect([api.status, api.message, api.code]).toEqual([503, 'Too many windows', 'SE-BUSY-EVENTS']);
		expect(errorFromBody(500, null, 'Internal Server Error').message).toBe('Internal Server Error');
	});

	it('keeps the values of an API error and fills its message with them (wave UI-8.1)', () => {
		const body = { error: { message: 'x', spark_edge_code: 'SE-BUSY-SWAP', busy_model: 'ling-3', model: 'lfm3', kind: 'chat' } };
		const error = errorFromBody(409, body, 'Conflict');
		expect(error.details).toMatchObject({ busy_model: 'ling-3', kind: 'chat' });
		expect(describeError(error, 'he').message).toBe("המודל 'ling-3' עונה עכשיו. צריך לעצור אותו כדי לטעון את 'lfm3' במקומו.");
		expect(describeError(error, 'en').message).toBe("The model 'ling-3' is answering now. Stop it to load 'lfm3' instead.");
	});

	it('turns a refused swap into a question, and nothing else (wave UI-8.1)', () => {
		const refused = errorFromBody(409, { error: { message: 'x', spark_edge_code: 'SE-BUSY-SWAP', busy_model: 'a', kind: 'agent', name: 'Claude Code' } }, 'Conflict');
		expect(swapQuestion(refused, 'b')).toEqual({ model: 'b', busyModel: 'a', kind: 'agent', name: 'Claude Code' });
		expect(swapQuestion(errorFromBody(503, { error: { message: 'x', spark_edge_code: 'SE-BUSY-LIMIT' } }, 'x'), 'b')).toBeUndefined();
		expect(swapQuestion(new Error('x'), 'b')).toBeUndefined();
	});

	it('answers an open swap question with no when a new one comes', async () => {
		const ask = new SwapAsk();
		const first = ask.ask({ model: 'b', busyModel: 'a', kind: 'chat', name: '' });
		const second = ask.ask({ model: 'c', busyModel: 'a', kind: 'chat', name: '' });
		expect(await first).toBe(false);
		expect(ask.question).toMatchObject({ model: 'c' });
		ask.answer(true);
		expect(await second).toBe(true);
		expect(ask.question).toBeNull();
	});

	it('writes the English error messages without Hebrew letters (wave UI-8)', () => {
		for (const [code, entry] of Object.entries(catalog)) expect(entry.en, code).not.toMatch(/[\u0590-\u05FF]/);
	});

	it('has the message of every error code of the manager, in both languages', () => {
		for (const [code, entry] of Object.entries(catalog)) {
			expect(codeMessage(code, 'he')).toBe(entry.he);
			expect(codeMessage(code, 'en')).toBe(entry.en);
		}
		expect(codeMessage('SE-NOT-A-CODE', 'he')).toBeUndefined();
	});

	it('says what happened in the language of the UI', () => {
		expect(describeError(new ApiError(503, 'x', 'SE-BUSY-EVENTS'), 'he').message).toBe(catalog['SE-BUSY-EVENTS']!.he);
		const conflict = describeError(new ApiError(409, 'Settings changed in another window.'), 'he');
		expect(conflict).toEqual({ message: 'ההגדרות השתנו בחלון אחר. נסו שוב.', detail: 'Settings changed in another window.' });
		expect(describeError(new TypeError('Failed to fetch'), 'en').message).toBe('No connection to Spark Edge.');
		expect(describeError(new Error('boom'), 'he')).toEqual({ message: 'הפעולה לא הצליחה.', detail: 'boom' });
		expect(errorText({ message: 'a', detail: 'b' })).toBe('a (b)');
		expect(errorText({ message: 'a' })).toBe('a');
	});
});

describe('formatting', () => {
	it('writes sizes and speeds as the prototype does', () => {
		expect(formatBytes('en', 117 * 1024 ** 3)).toBe('117GB');
		expect(formatBytes('en', 11.2 * 1024 ** 3)).toBe('11.2GB');
		expect(formatBytes('en', 16 * 1024 ** 3)).toBe('16GB');
		expect(formatRate('en', 182 * 1024 ** 2)).toBe('182MB/s');
		expect(formatGigabytes('he', 11.24 * 1024 ** 3)).toBe('11.2');
	});

	it('splits a message around its values, in each word order', () => {
		expect(translateParts('he', 'strip.memory', { used: '11.2', total: '16GB' })).toEqual([
			{ text: 'זיכרון ' },
			{ text: '11.2', param: 'used' },
			{ text: ' מתוך ' },
			{ text: '16GB', param: 'total' }
		]);
		expect(translateParts('en', 'strip.speed', { value: '3.1' })).toEqual([{ text: '3.1', param: 'value' }, { text: ' tokens/s' }]);
	});
});
