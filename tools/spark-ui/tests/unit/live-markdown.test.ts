// The formatted look of the message box while writing (3.20).
import { describe, expect, it } from 'vitest';
import { linesOf, liveLines, liveParts } from '$lib/features/chat/live-markdown';

describe('the parts of a line', () => {
	it('reads the signs, also one inside the other', () => {
		expect(liveParts('a **b *c*** `d*e*f` ~~g~~')).toEqual([
			{ text: 'a ' },
			{ text: 'b ', strong: true },
			{ text: 'c', strong: true, em: true },
			{ text: ' ' },
			{ text: 'd*e*f', code: true },
			{ text: ' ' },
			{ text: 'g', strike: true }
		]);
		expect(liveParts('[docs](https://example.com) end')).toEqual([{ text: 'docs', link: true }, { text: ' end' }]);
	});

	it('leaves signs that are not a pair, and underscores in names, as they are', () => {
		for (const text of ['2 * 3 * 4', 'file_name_here', '**open', 'a ` b', 'קובץ_של_הפרויקט']) expect(liveParts(text), text).toEqual([{ text }]);
		expect(liveParts('זה _חשוב_ מאוד')).toEqual([{ text: 'זה ' }, { text: 'חשוב', em: true }, { text: ' מאוד' }]);
	});

	it('never loses text, whatever is written', () => {
		const signs = ['*', '**', '_', '`', '~~', '[', '](', ')', 'a', ' ', 'b'];
		let seed = 7;
		for (let round = 0; round < 500; round++) {
			const text = Array.from({ length: 12 }, () => signs[(seed = (seed * 1103515245 + 12345) % 2147483648) % signs.length]).join('');
			const letters = (value: string) => value.replace(/[^ab]/g, '');
			if (text.includes('](')) continue;
			expect(letters(liveParts(text).map((part) => part.text).join('')), text).toBe(letters(text));
		}
	});
});

describe('the lines', () => {
	it('knows headings, lists, quotes, rules and code', () => {
		const lines = liveLines('# Title\n- one\n  - two\n3. three\n> said\n---\n```js\n# not a title\n```\nend');
		expect(lines.map((line) => [line.kind, line.mark, line.depth])).toEqual([
			['heading', '', 1],
			['bullet', '•', 0],
			['bullet', '•', 1],
			['number', '3.', 0],
			['quote', '', 0],
			['rule', '', 0],
			['fence', 'js', 0],
			['code', '', 0],
			['fence', '', 0],
			['text', '', 0]
		]);
		expect(lines[7]?.parts).toEqual([{ text: '# not a title' }]);
	});

	it('finds the line of the cursor, and the lines of a selection', () => {
		expect(linesOf('ab\ncd\nef', 2, 2)).toEqual({ from: 0, to: 0 });
		expect(linesOf('ab\ncd\nef', 3, 3)).toEqual({ from: 1, to: 1 });
		expect(linesOf('ab\ncd\nef', 1, 7)).toEqual({ from: 0, to: 2 });
	});
});
