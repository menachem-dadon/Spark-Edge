// The blocks of an answer that is still being written (wave UI-8): only the last one is drawn again.
import { describe, expect, it } from 'vitest';
import { splitBlocks } from '$lib/features/chat/blocks';

describe('the blocks of an answer', () => {
	it('splits at blank lines and keeps the text whole', () => {
		const text = '# Title\n\nFirst paragraph\nsame paragraph\n\n\nSecond paragraph';
		expect(splitBlocks(text)).toEqual(['# Title\n', 'First paragraph\nsame paragraph\n\n', 'Second paragraph']);
		expect(splitBlocks(text).join('\n')).toBe(text);
	});

	it('never splits a code block, even with blank lines inside or an unclosed fence', () => {
		const code = 'Before\n\n```python\nx = 1\n\n\ny = 2\n```\n\nAfter';
		expect(splitBlocks(code)).toEqual(['Before\n', '```python\nx = 1\n\n\ny = 2\n```\n', 'After']);
		expect(splitBlocks('~~~~\na\n\n```\nb\n~~~~\n\nc')).toEqual(['~~~~\na\n\n```\nb\n~~~~\n', 'c']);
		expect(splitBlocks('```js\nlet a;\n\nlet b;')).toEqual(['```js\nlet a;\n\nlet b;']);
	});

	it('never splits display math', () => {
		expect(splitBlocks('$$\na\n\nb\n$$\n\nText')).toEqual(['$$\na\n\nb\n$$\n', 'Text']);
		expect(splitBlocks('\\[\nx\n\n\\]\n\nText')).toEqual(['\\[\nx\n\n\\]\n', 'Text']);
		expect(splitBlocks('$$x$$\n\nText')).toEqual(['$$x$$\n', 'Text']);
	});

	it('keeps a list or a quote with blank lines inside as one block', () => {
		const list = '1. one\n\n2. two\n\n   more of two\n\n- other list\n\nAfter';
		expect(splitBlocks(list)).toEqual(['1. one\n\n2. two\n\n   more of two\n\n- other list\n', 'After']);
		expect(splitBlocks('> a\n\n> b\n\nc')).toEqual(['> a\n\n> b\n', 'c']);
		expect(splitBlocks('- a\n\n> b')).toEqual(['- a\n', '> b']);
	});

	it('keeps blank lines at the start with the first text, and an empty text as one block', () => {
		expect(splitBlocks('\n\nHello\n\nWorld')).toEqual(['\n\nHello\n', 'World']);
		expect(splitBlocks('')).toEqual(['']);
	});

	it('while the text grows, the blocks before the last one stay as they were', () => {
		const text = 'Intro paragraph.\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n- item\n\n- item two\n\nLast words here.';
		let earlier: string[] = [];
		for (let end = 1; end <= text.length; end++) {
			const blocks = splitBlocks(text.slice(0, end));
			expect(blocks.join('\n')).toBe(text.slice(0, end));
			// Only the last two blocks of before may change: a new line such as "-" is a block of its own until
			// the space after it shows that it is one more item of the list above it.
			for (let index = 0; index < earlier.length - 2; index++) {
				expect(blocks[index]?.trimEnd()).toBe(earlier[index]?.trimEnd());
			}
			earlier = blocks;
		}
	});
});
