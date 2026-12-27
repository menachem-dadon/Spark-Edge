import { describe, expect, it } from 'vitest';
import { closeSigns } from '$lib/features/chat/open-signs';

describe('signs of Markdown that wait for their other half', () => {
	it.each([
		['plain text stays', 'one two', 'one two'],
		['bold from its first word', 'so **two', 'so **two**'],
		['bold that closed', 'so **two words** and', 'so **two words** and'],
		['bold after a Hebrew prefix', '\u05D4**\u05DE\u05D5\u05D3\u05DC', '\u05D4**\u05DE\u05D5\u05D3\u05DC**'],
		['stars with nothing after them', 'so **', 'so'],
		['bold and italic together', 'a ***b', 'a ***b***'],
		['italic inside bold', 'a **b *c', 'a **b *c***'],
		['the inner one closed', 'a **b *c* d', 'a **b *c* d**'],
		['a line through', 'a ~~b', 'a ~~b~~'],
		['code from its first word', 'run `ls', 'run `ls`'],
		['signs inside code', 'run `a **b', 'run `a **b`'],
		['code that closed', 'run `a **b` now', 'run `a **b` now'],
		['code with nothing in it', 'run `', 'run '],
		['code inside bold', '**run `ls', '**run `ls`**'],
		['a point of a list', '* one', '* one'],
		['bold in a point', '* **one', '* **one**'],
		['multiplication', '2 * 3 and 2*3', '2 * 3 and 2*3'],
		['a name with underscores', 'the snake_case_name', 'the snake_case_name'],
		['a sign that is only a sign', 'a \\*b', 'a \\*b'],
		['only the last line', 'a **b\n\nc', 'a **b\n\nc'],
		['code blocks', '```js\nconst a = `b', '```js\nconst a = `b'],
		['after a code block', '```\na\n```\nso **b', '```\na\n```\nso **b**']
	])('%s', (_, text, shown) => {
		expect(closeSigns(text)).toBe(shown);
	});
});
