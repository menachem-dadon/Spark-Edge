// Wave UI-8.3 (8.3.13): math in \[ \], \( \) and \boxed{} becomes math that remark-math reads, and code stays as written.
import { describe, expect, it } from 'vitest';
import { endsInFence, splitBlocks } from '$lib/features/chat/blocks';
import { renderMarkdown } from '$lib/features/chat/markdown';
import { normalizeMath } from '$lib/features/chat/math-text';

const labels = { copy: 'Copy', preview: 'Preview', code: 'Code', enlarge: 'Open large', diagram: 'Diagram', diagramWait: 'Preparing the diagram', fold: 'Collapse' };

describe('normalizeMath', () => {
	it('turns \\( \\) into inline math and \\[ \\] in a line into inline display math', () => {
		expect(normalizeMath('the area \\( \\pi r^2 \\) here')).toBe('the area $\\pi r^2$ here');
		expect(normalizeMath('so \\[x = 2\\] and more')).toBe('so $$x = 2$$ and more');
	});

	it('turns \\[ \\] alone on its lines into a math block', () => {
		expect(normalizeMath('Before:\n\\[\n\\frac{a}{b}\n\\]\nAfter.')).toBe('Before:\n$$\n\\frac{a}{b}\n$$\nAfter.');
		expect(normalizeMath('\\[ x^2 + 1 \\]')).toBe('$$\nx^2 + 1\n$$');
	});

	it('marks \\boxed{} without math signs, with nested braces', () => {
		expect(normalizeMath('The answer is \\boxed{42}.')).toBe('The answer is $\\boxed{42}$.');
		expect(normalizeMath('\\boxed{\\frac{1}{2}}')).toBe('$\\boxed{\\frac{1}{2}}$');
		// Already inside math: left alone.
		expect(normalizeMath('$\\boxed{42}$')).toBe('$\\boxed{42}$');
		expect(normalizeMath('\\[ \\boxed{x = 3} \\]')).toBe('$$\nx = 3\n$$'.replace('x = 3', '\\boxed{x = 3}'));
	});

	it('works inside Hebrew text and inside a list', () => {
		expect(normalizeMath('התשובה היא \\( x = 5 \\) בדיוק.')).toBe('התשובה היא $x = 5$ בדיוק.');
		expect(normalizeMath('התשובה הסופית: \\boxed{7}')).toBe('התשובה הסופית: $\\boxed{7}$');
		expect(normalizeMath('- first \\( a \\)\n- second \\[ b \\]')).toBe('- first $a$\n- second $$b$$');
	});

	it('never changes code blocks or inline code', () => {
		const fenced = 'Code:\n\n```latex\n\\[ x \\]\n\\boxed{1}\n```\n\nand \\( y \\)';
		expect(normalizeMath(fenced)).toBe('Code:\n\n```latex\n\\[ x \\]\n\\boxed{1}\n```\n\nand $y$');
		expect(normalizeMath('write `\\(x\\)` in TeX')).toBe('write `\\(x\\)` in TeX');
		expect(normalizeMath('``a ` \\[b\\] ``')).toBe('``a ` \\[b\\] ``');
		expect(normalizeMath('~~~\n\\(z\\)\n~~~')).toBe('~~~\n\\(z\\)\n~~~');
	});

	it('keeps escapes and math that is already marked', () => {
		expect(normalizeMath('a line break \\\\[2pt] stays')).toBe('a line break \\\\[2pt] stays');
		expect(normalizeMath('$$\n\\begin{aligned} a \\\\[2pt] b \\end{aligned}\n$$')).toBe('$$\n\\begin{aligned} a \\\\[2pt] b \\end{aligned}\n$$');
		expect(normalizeMath('costs \\$5, then \\(x\\)')).toBe('costs \\$5, then $x$');
		expect(normalizeMath('$a$ and \\(b\\)')).toBe('$a$ and $b$');
	});

	it('leaves math that is not closed as text, so what comes after it is not broken', () => {
		expect(normalizeMath('open \\[ x + 1')).toBe('open \\[ x + 1');
		expect(normalizeMath('open \\( x\n\nnext paragraph \\(y\\)')).toBe('open \\( x\n\nnext paragraph $y$');
		expect(normalizeMath('\\boxed{1 + ')).toBe('\\boxed{1 + ');
	});
});

describe('math in the rendered message', () => {
	it('draws each form with KaTeX, and the boxed answer with its frame', async () => {
		for (const text of ['\\(x^2\\)', '\\[\nx^2\n\\]', 'התשובה: \\boxed{42}', '1. \\(a+b\\)']) {
			const html = await renderMarkdown(text, labels);
			expect(html, text).toContain('class="katex');
			expect(html, text).not.toContain('\\(');
		}
		expect(await renderMarkdown('\\boxed{42}', labels)).toContain('fbox');
		const display = await renderMarkdown('Before\n\n\\[\n\\frac{1}{2}\n\\]\n\nAfter', labels);
		expect(display).toContain('katex-display');
	});

	it('keeps \\[ inside a code block as code', async () => {
		const html = await renderMarkdown('```tex\n\\[ x \\]\n```', labels);
		expect(html).not.toContain('katex');
		expect(html).toContain('\\[ x \\]');
	});

	it('a block that is still written does not break: the open math waits as text', async () => {
		const blocks = splitBlocks('Start\n\n\\[\nx +');
		expect(blocks.at(-1)).toBe('\\[\nx +');
		expect(await renderMarkdown(blocks.at(-1) ?? '', labels)).toContain('x +');
	});
});

describe('endsInFence', () => {
	it('tells a code block that is still being written', () => {
		expect(endsInFence('text\n```mermaid\ngraph TD')).toBe(true);
		expect(endsInFence('```mermaid\ngraph TD\n```')).toBe(false);
		expect(endsInFence('```html\n<b>x</b>\n```\n\n```js\nlet')).toBe(true);
		expect(endsInFence('no code')).toBe(false);
	});
});
