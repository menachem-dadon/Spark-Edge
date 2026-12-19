// Many models write math as \[ ... \] and \( ... \), and a final answer as \boxed{...} without math signs. Markdown reads
// "\[" as a plain "[", so the math shows as raw text. Before the Markdown is read, these forms become the $$ ... $$ and
// $ ... $ that remark-math knows. Code (fenced blocks and `inline code`) and math that is already marked stay as written.

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

function closesFence(line: string, fence: string): boolean {
	const match = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
	return match !== null && match[1]?.[0] === fence[0] && (match[1]?.length ?? 0) >= fence.length;
}

// A blank line starts at this line break: the paragraph ends here.
function paragraphEnd(text: string, at: number): boolean {
	let next = at + 1;
	while (text[next] === ' ' || text[next] === '\t') next += 1;
	return next >= text.length || text[next] === '\n';
}

// The index of the closing "\]" or "\)" from "from", or -1. A paragraph break ends inline math.
function closing(text: string, from: number, close: string, inline: boolean): number {
	for (let at = from; at < text.length; at++) {
		const char = text[at];
		if (char === '\\') {
			if (text[at + 1] === close) return at;
			at += 1;
			continue;
		}
		if (inline && char === '\n' && paragraphEnd(text, at)) return -1;
	}
	return -1;
}

// The index after the "}" that closes the "{" at "open", with nested braces, or -1.
function braceEnd(text: string, open: number): number {
	let depth = 0;
	for (let at = open; at < text.length; at++) {
		const char = text[at];
		if (char === '\\') {
			at += 1;
			continue;
		}
		if (char === '{') depth += 1;
		else if (char === '}') {
			depth -= 1;
			if (depth === 0) return at + 1;
		}
		else if (char === '\n' && paragraphEnd(text, at)) return -1;
	}
	return -1;
}

// "$...$" that remark-math reads as math: no space after the first sign or before the last one, and no digit after it,
// so "$5 and $10" stays text.
function dollarEnd(text: string, open: number): number {
	if (/\s/.test(text[open + 1] ?? ' ')) return -1;
	for (let at = open + 1; at < text.length; at++) {
		const char = text[at];
		if (char === '\n') return -1;
		if (char === '\\') {
			at += 1;
			continue;
		}
		if (char === '$') return /\s/.test(text[at - 1] ?? ' ') || /\d/.test(text[at + 1] ?? '') ? -1 : at + 1;
	}
	return -1;
}

const atLineStart = (text: string, at: number) => /^[ \t]*$/.test(text.slice(text.lastIndexOf('\n', at - 1) + 1, at));
function atLineEnd(text: string, at: number): boolean {
	const end = text.indexOf('\n', at);
	return /^[ \t]*$/.test(text.slice(at, end < 0 ? undefined : end));
}

// The index after the run of backticks that closes inline code opened by "run" at "at", or -1. Only a run of the same length closes it.
function codeEnd(text: string, at: number, run: string): number {
	let from = at + run.length;
	for (;;) {
		const found = text.indexOf(run, from);
		if (found < 0) return -1;
		let stop = found;
		while (text[stop] === '`') stop += 1;
		if (stop - found === run.length) return stop;
		from = stop;
	}
}

// One piece of text with no code fences in it.
type LiteralRange = { start: number; end: number };

function convertProse(text: string, literal: readonly LiteralRange[] = []): string {
	let out = '';
	let at = 0;
	let index = 0;
	while (at < text.length) {
		let range = literal[index];
		while (range && range.end <= at) range = literal[++index];
		if (range && range.start <= at) {
			out += text.slice(at, range.end);
			at = range.end;
			continue;
		}
		const char = text[at] ?? '';
		if (char === '`') {
			let length = 1;
			while (text[at + length] === '`') length += 1;
			const end = codeEnd(text, at, '`'.repeat(length));
			const stop = end < 0 ? at + length : end;
			out += text.slice(at, stop);
			at = stop;
			continue;
		}
		if (char === '$') {
			if (text[at + 1] === '$') {
				const end = text.indexOf('$$', at + 2);
				const stop = end < 0 ? at + 2 : end + 2;
				out += text.slice(at, stop);
				at = stop;
				continue;
			}
			const end = dollarEnd(text, at);
			out += text.slice(at, end < 0 ? at + 1 : end);
			at = end < 0 ? at + 1 : end;
			continue;
		}
		if (char !== '\\') {
			out += char;
			at += 1;
			continue;
		}
		const next = text[at + 1];
		if (next === '[' || next === '(') {
			const inline = next === '(';
			const end = closing(text, at + 2, inline ? ')' : ']', inline);
			const inner = end < 0 ? '' : text.slice(at + 2, end).trim();
			if (end >= 0 && inner) {
				if (inline) out += `$${inner}$`;
				// Math alone on its lines is a math block; inside a line it stays in the line.
				else if (atLineStart(text, at) && atLineEnd(text, end + 2)) out += `$$\n${inner}\n$$`;
				else out += `$$${inner}$$`;
				at = end + 2;
				continue;
			}
		}
		if (text.startsWith('boxed{', at + 1)) {
			const end = braceEnd(text, at + 6);
			if (end > 0) {
				out += `$${text.slice(at, end)}$`;
				at = end;
				continue;
			}
		}
		// Any other escape stays as it is, with the sign after it (so "\$" and "\\[" are not math).
		out += text.slice(at, at + 2);
		at += 2;
	}
	return out;
}

export const needsMathNormalization = (text: string) => /\\[[(]|\\boxed\{/.test(text);

export function normalizeMath(text: string, literal?: readonly LiteralRange[]): string {
	if (!needsMathNormalization(text)) return text;
	if (literal) return convertProse(text, literal);
	const out: string[] = [];
	let prose: string[] = [];
	let fence: string | null = null;
	const flush = () => {
		if (prose.length) out.push(convertProse(prose.join('\n')));
		prose = [];
	};
	for (const line of text.split('\n')) {
		if (fence) {
			out.push(line);
			if (closesFence(line, fence)) fence = null;
			continue;
		}
		const open = FENCE.exec(line);
		if (open?.[1]) {
			flush();
			fence = open[1];
			out.push(line);
			continue;
		}
		prose.push(line);
	}
	flush();
	return out.join('\n');
}
