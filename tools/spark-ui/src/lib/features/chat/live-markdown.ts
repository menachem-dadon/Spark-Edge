// "Markdown formatting while writing" (3.20): splits the text of the message box into lines, and each line into
// the parts that the box shows in place of the Markdown signs. The box itself keeps the plain text.

export interface LivePart {
	text: string;
	strong?: boolean;
	em?: boolean;
	strike?: boolean;
	code?: boolean;
	link?: boolean;
}

export interface LiveLine {
	// The line as it was written.
	source: string;
	kind: 'text' | 'heading' | 'bullet' | 'number' | 'quote' | 'fence' | 'code' | 'rule';
	// What comes before the text: the dot of a list, the number, or the language of a code block.
	mark: string;
	// How deep a list line is, from the spaces before it.
	depth: number;
	parts: LivePart[];
}

type Style = Omit<LivePart, 'text'>;

const inline: { pattern: RegExp; style: Style; plain?: boolean }[] = [
	{ pattern: /(`+)(?!`)([\s\S]*?[^`])\1(?!`)/, style: { code: true }, plain: true },
	{ pattern: /(\*\*)(?=\S)([\s\S]*?\S)\1(?!\*)/, style: { strong: true } },
	{ pattern: /(?<![\p{L}\p{N}_])(__)(?=\S)([\s\S]*?\S)\1(?![\p{L}\p{N}_])/u, style: { strong: true } },
	{ pattern: /(~~)(?=\S)([\s\S]*?\S)\1/, style: { strike: true } },
	{ pattern: /(?<![*\w])(\*)(?=[^\s*])([^*]*[^\s*])\1(?!\*)/, style: { em: true } },
	// An underscore inside a word (file_name_here) is not a sign.
	{ pattern: /(?<![\p{L}\p{N}_])(_)(?=[^\s_])([^_]*[^\s_])\1(?![\p{L}\p{N}_])/u, style: { em: true } },
	{ pattern: /()\[([^\]]+)\]\([^()\s]+\)/, style: { link: true } }
];

export function liveParts(text: string, style: Style = {}): LivePart[] {
	let first: { at: number; length: number; inner: string; style: Style; plain: boolean } | null = null;
	for (const rule of inline) {
		const match = rule.pattern.exec(text);
		if (!match || (first && match.index >= first.at)) continue;
		first = { at: match.index, length: match[0].length, inner: match[2] ?? '', style: rule.style, plain: rule.plain ?? false };
	}
	if (!first) return text ? [{ text, ...style }] : [];
	const inside = { ...style, ...first.style };
	return [
		...(first.at > 0 ? [{ text: text.slice(0, first.at), ...style }] : []),
		...(first.plain ? [{ text: first.inner, ...inside }] : liveParts(first.inner, inside)),
		...liveParts(text.slice(first.at + first.length), style)
	];
}

export function liveLines(text: string): LiveLine[] {
	let fence = '';
	return text.split('\n').map((source): LiveLine => {
		const open = /^\s{0,3}(`{3,}|~{3,})\s*([^`]*)$/.exec(source);
		if (fence) {
			if (open && open[1]?.startsWith(fence) && !open[2]?.trim()) {
				fence = '';
				return { source, kind: 'fence', mark: '', depth: 0, parts: [] };
			}
			return { source, kind: 'code', mark: '', depth: 0, parts: source ? [{ text: source }] : [] };
		}
		if (open) {
			fence = open[1] ?? '';
			return { source, kind: 'fence', mark: open[2]?.trim() ?? '', depth: 0, parts: [] };
		}
		if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(source)) return { source, kind: 'rule', mark: '', depth: 0, parts: [] };
		const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*$/.exec(source);
		if (heading) return { source, kind: 'heading', mark: '', depth: heading[1]?.length ?? 1, parts: liveParts(heading[2] ?? '') };
		const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(source);
		if (bullet) return { source, kind: 'bullet', mark: '•', depth: Math.floor((bullet[1]?.length ?? 0) / 2), parts: liveParts(bullet[2] ?? '') };
		const number = /^(\s*)(\d{1,9}[.)])\s+(.*)$/.exec(source);
		if (number) return { source, kind: 'number', mark: number[2] ?? '', depth: Math.floor((number[1]?.length ?? 0) / 2), parts: liveParts(number[3] ?? '') };
		const quote = /^\s{0,3}>\s?(.*)$/.exec(source);
		if (quote) return { source, kind: 'quote', mark: '', depth: 0, parts: liveParts(quote[1] ?? '') };
		return { source, kind: 'text', mark: '', depth: 0, parts: liveParts(source) };
	});
}

// The lines that stay as written: the one with the cursor, or all the lines of a selection.
export function linesOf(text: string, start: number, end: number): { from: number; to: number } {
	const count = (until: number) => text.slice(0, until).split('\n').length - 1;
	return { from: count(start), to: count(end) };
}
