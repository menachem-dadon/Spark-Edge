// Splits Markdown into its top-level blocks: at blank lines, never inside code fences or math, a list or a quote.
// While an answer streams, the blocks before the last one do not change any more, so only the last one is drawn again.
// The order and the text stay the same: blocks.join('\n') is the text.

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const LIST_ITEM = /^ {0,3}([-*+]|\d{1,9}[.)])[ \t]/;
const QUOTE = /^ {0,3}>/;

function closesFence(line: string, fence: string): boolean {
	const match = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
	return match !== null && match[1]?.[0] === fence[0] && (match[1]?.length ?? 0) >= fence.length;
}

// A line that opens display math ($$ or \[) and does not close it on the same line.
function opensMath(line: string): '$$' | '\\]' | null {
	const trimmed = line.trim();
	if (trimmed.startsWith('$$') && !trimmed.slice(2).includes('$$')) return '$$';
	if (trimmed.startsWith('\\[') && !trimmed.includes('\\]')) return '\\]';
	return null;
}

// The text ends inside a code fence that is not closed yet: its last code block is still being written.
export function endsInFence(source: string): boolean {
	let fence: string | null = null;
	for (const line of source.split('\n')) {
		if (fence) {
			if (closesFence(line, fence)) fence = null;
			continue;
		}
		const open = FENCE.exec(line);
		if (open?.[1]) fence = open[1];
	}
	return fence !== null;
}

export function splitBlocks(source: string): string[] {
	const blocks: string[] = [];
	let current: string[] = [];
	let fence: string | null = null;
	let math: '$$' | '\\]' | null = null;
	let blank = false;
	// Blank lines before the first text stay with it.
	let text = false;
	// What the block on hand is made of, so a list or a quote with blank lines inside stays one block.
	let kind: 'list' | 'quote' | 'other' = 'other';
	for (const line of source.split('\n')) {
		if (fence) {
			current.push(line);
			if (closesFence(line, fence)) fence = null;
			continue;
		}
		if (math) {
			current.push(line);
			if (line.includes(math)) math = null;
			continue;
		}
		if (line.trim() === '') {
			blank = true;
			current.push(line);
			continue;
		}
		const lineKind = LIST_ITEM.test(line) ? 'list' : QUOTE.test(line) ? 'quote' : 'other';
		// After a blank line, a line at the start of the row opens a new block. An indented line goes on with a list item,
		// and a new item of the same list (or more of the same quote) stays with it, so a list is drawn as one list.
		if (blank && text && !/^[ \t]/.test(line) && !(lineKind !== 'other' && lineKind === kind)) {
			blocks.push(current.join('\n'));
			current = [];
			kind = 'other';
		}
		blank = false;
		text = true;
		current.push(line);
		if (lineKind !== 'other') kind = lineKind;
		const open = FENCE.exec(line);
		if (open?.[1]) fence = open[1];
		else math = opensMath(line);
	}
	if (current.length > 0) blocks.push(current.join('\n'));
	return blocks;
}
