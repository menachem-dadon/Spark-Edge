import { describe, expect, it } from 'vitest';
import { shown, stepOf } from '$lib/features/chat/think-steps';

describe('the step that a folded thinking shows', () => {
	it.each([
		['nothing whole yet', 'Okay, the user wants', ''],
		['the first sentence, without the word that opens it', 'Okay, so the user wants a guide. Let me', 'The user wants a guide'],
		['the last paragraph', 'The user wants a guide.\n\nHmm, I need to check the numbers first. Then', 'I need to check the numbers first'],
		['a paragraph whose sentence is not whole keeps the last one', 'The user wants a guide.\n\nI need to che', 'The user wants a guide'],
		['a title of a numbered list', '1.  **Analyze the Request:**\n    * User wants a guide.\n    * Lang', 'Analyze the Request'],
		['the last title', '**Reading the question**\n\nThe user asks.\n\n**Planning the answer**\n\nI will write it. And', 'Planning the answer'],
		['a heading', '## Checking the numbers\nTwo and two are', 'Checking the numbers'],
		['a title that is still written', '**Reading the question**\n\n**Planning the', 'Reading the question'],
		['code is not a step', 'I will write the code now.\n\n```python\n# a comment of two words.\n', 'I will write the code now'],
		['a number alone is not a step', 'The sum is easy to find.\n\n12.\n\n4', 'The sum is easy to find'],
		['a point of a list, without its signs', 'Let me list them.\n\n- the `cache` of **experts** is small. It', 'The cache of experts is small'],
		['Hebrew', '\u05D4\u05DE\u05E9\u05EA\u05DE\u05E9 \u05E8\u05D5\u05E6\u05D4 \u05DE\u05D3\u05E8\u05D9\u05DA. \u05D0\u05D6', '\u05D4\u05DE\u05E9\u05EA\u05DE\u05E9 \u05E8\u05D5\u05E6\u05D4 \u05DE\u05D3\u05E8\u05D9\u05DA']
	])('%s', (_, thinking, step) => {
		expect(shown(stepOf(thinking))).toBe(step);
	});

	it('a long sentence ends at a word', () => {
		const step = stepOf(`${'many words '.repeat(30)}end. x`);
		expect(step.length).toBeLessThanOrEqual(91);
		expect(step).toMatch(/(?:many|words)\u2026$/);
	});

	it('reads only the end of a very long thinking', () => {
		const long = `**The first title**\n\n${'One more sentence about it.\n\n'.repeat(2000)}`;
		const start = performance.now();
		expect(stepOf(long)).toBe('One more sentence about it');
		expect(performance.now() - start).toBeLessThan(50);
	});
});
