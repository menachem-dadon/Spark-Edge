import { describe, expect, it } from 'vitest';
import { CASES } from './think-cases';
import { hebrewStep } from '$lib/i18n/thinking/think-hebrew';
import { loadReader, ThinkNow } from '$lib/features/chat/think-now.svelte';
import { isCode, openingOf, shown, stepOf } from '$lib/features/chat/think-steps';

describe('only the opening of a line shows', () => {
	it.each([
		['The user wants a landing page for a small flower shop, in one HTML file, with a warm look and a form for orders.', 'The user wants a landing page for a small flower shop'],
		['I should explain how to change the pictures, because the owner is not a programmer.', 'I should explain how to change the pictures'],
		['Wait, the button is too close to the edge of the screen, and the text is hard to read.', 'The button is too close to the edge of the screen'],
		['3.  **Plan the Page Structure:**', 'Plan the Page Structure'],
		['The gallery uses `display: grid`, so the pictures should wrap by themselves when the window is narrow.', 'The gallery uses `display: grid`'],
		['The user asks: "Where is the station?"', 'The user asks: "Where is the station?"']
	])('%s', (line, opening) => expect(openingOf(line)).toBe(opening));
	it('is never long', () => expect(openingOf('many words '.repeat(40)).length).toBeLessThan(70));
	it('takes the marks of a name off', () => expect(shown('The gallery uses `grid`')).toBe('The gallery uses grid'));
});

describe('code is no step', () => {
	it.each(['<header class="top"><h1>Fresh flowers</h1></header>', '<!DOCTYPE html>', '  body { margin: 0; background: #fff8f0; }', 'const total = prices.length;', 'def add(a, b):', 'import os', '"name": "shop",', '| Day | Price |', 'npm install vite', '// adds the prices', '$$x^2 + 2$$', 'SELECT name FROM flowers'])('%s', (line) => {
		expect(isCode(line)).toBe(true);
		expect(openingOf(line)).toBe('');
	});
	it.each(['The page has a header and a footer', 'I need to import the pictures', 'Let me check the `price` of each flower', 'If the list is empty, show a message', 'For the header, a warm color is best'])('%s', (line) => expect(isCode(line)).toBe(false));
});

describe('a line that says nothing alone is no step', () => {
	it.each(['The answer is:', 'I need to', 'Common tools include:', 'Thinking Process:', 'Let me think.', '42', 'index.html'])('%s', (line) => expect(openingOf(line)).toBe(''));
});

describe('the step of a thinking that grows', () => {
	const text = 'The user wants a page for a flower shop.\n\n1.  **Choose the Color Palette:**\n    *   Buttons: deep red.\n\nNow I\'ll write the code:\n\n```html\n<body>\n  <h1>Fresh flowers</h1>\n</body>\n```\n\nLet me check if the form works on a small screen.\n\nI need to increase the font size.\n\n';
	it('passes over the code and goes on after a title', () => {
		const seen: string[] = [];
		for (let end = 1; end <= text.length; end++) { const step = stepOf(text.slice(0, end)); if (step && step !== seen.at(-1)) seen.push(step); }
		expect(seen).toEqual(['The user wants a page for a flower shop', 'Choose the Color Palette', 'Let me check if the form works on a small screen', 'I need to increase the font size']);
	});
});

describe('the dictionary', () => {
	it.each(CASES.trim().split('\n').map((line) => line.split(' = ') as [string, string]))('%s', (line, hebrew) => expect(hebrewStep(line).text).toBe(hebrew));
	it('leaves a line it does not know as it is', () => expect(hebrewStep('Petals drift sideways whenever somebody scrolls too fast')).toEqual({ text: '', how: 'none' }));
	it('keeps the sign of a number', () => expect(hebrewStep('We need -0.2').text).toBe('צריך -0.2'));
});

describe('what a folded thinking shows', () => {
	it('is in Hebrew where the dictionary knows it, and only the opening of the original where it does not', async () => {
		const read = await loadReader(true);
		expect(read('')).toBe('');
		expect(read('**Choose the Color Palette:**\n\n')).toBe('בחירת ערכת הצבעים');
		expect(read('Petals drift sideways whenever somebody scrolls too fast, which looks odd.\n\n')).toBe('Petals drift sideways whenever somebody scrolls too fast');
	});
	it('is the original in another window, or when the reader chose it', async () => {
		const read = await loadReader(false);
		expect(read('**Choose the Color Palette:**\n\n')).toBe('Choose the Color Palette');
		expect(read('The gallery uses `display: grid`, so the pictures wrap by themselves.\n\n')).toBe('The gallery uses display: grid');
	});
	it('does not change for a line that reads the same, and keeps the last four', () => {
		const now = new ThinkNow();
		expect(now.add('')).toBe(false);
		expect(now.add('one')).toBe(true);
		expect(now.add('one')).toBe(false);
		for (const text of ['two', 'three', 'four', 'five']) now.add(text);
		expect(now.steps.map((step) => step.text)).toEqual(['two', 'three', 'four', 'five']);
		expect(new Set(now.steps.map((step) => step.id)).size).toBe(4);
	});
});
