// What the model thinks about now, in a few words, from the text of its thinking: the last title it wrote, or the first sentence of
// its last paragraph. No other model reads it, so it costs nothing.

// Only the end of a long thinking is read.
const TAIL = 8000;
const LONGEST = 90;
const TITLE = /^[ \t]*(?:#{1,6}[ \t]+(.+?)[ \t]*#*|(?:(?:\d{1,3}[.)]|[-*+])[ \t]+)?\*\*(.+?)\*\*[ \t]*:?.*)$/;
// Words that open a sentence and say nothing.
const FILLER = /^(?:okay|ok|hmm+|wait|so|well|now|alright|all right|right|actually|but wait|let's see)\b[,.!:]*[ \t]+(?=\S)/i;
const SENTENCE_END = /[.!?:](?=\s|$)|[\u3002\uFF01\uFF1F]/;
const LETTERS = /\p{L}{2,}/gu;

function clean(text: string): string {
	let line = text
		.replace(/^[ \t]*(?:>[ \t]*|[-*+][ \t]+|\d{1,3}[.)][ \t]+|#{1,6}[ \t]+)+/, '')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/\*\*|__|`|~~|(?<!\w)\*(?=\S)|(?<=\S)\*(?!\w)/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	for (let times = 0; times < 3 && FILLER.test(line); times++) line = line.replace(FILLER, '');
	line = line.replace(/[\s.:,;]+$/, '');
	if (line.length > LONGEST) line = `${line.slice(0, line.lastIndexOf(' ', LONGEST) > LONGEST / 2 ? line.lastIndexOf(' ', LONGEST) : LONGEST).replace(/[\s.:,;]+$/, '')}\u2026`;
	return line.charAt(0).toUpperCase() + line.slice(1);
}

// Two words at least: a number, a sign or a name alone says nothing.
const says = (line: string) => (line.match(LETTERS)?.length ?? 0) >= 2;

// The step of a thinking that is still written. Only what is whole counts, so a step never changes its words. Empty while there is none.
export function stepOf(thinking: string): string {
	const from = Math.max(0, thinking.length - TAIL);
	// A piece that starts in the middle of a line loses that line.
	const text = from ? thinking.slice(thinking.indexOf('\n', from) + 1) : thinking;
	const lines = text.split('\n');
	const whole = lines.slice(0, -1);
	let code = false;
	let title = '';
	const plain = lines.map((line) => {
		const fence = /^[ \t]*(?:```|~~~)/.test(line);
		if (fence) code = !code;
		return fence || code ? '' : line;
	});
	for (let index = whole.length - 1; index >= 0; index--) {
		const found = TITLE.exec(plain[index]!);
		title = found ? clean(found[1] ?? found[2] ?? '') : '';
		if (says(title)) return title;
	}
	// No titles: the first sentence of the last paragraph that has a whole one.
	const paragraphs = plain.join('\n').split(/\n[ \t]*\n/);
	for (let index = paragraphs.length - 1; index >= 0; index--) {
		const paragraph = paragraphs[index]!.trim();
		const open = index === paragraphs.length - 1;
		for (let rest = paragraph; rest; ) {
			const end = SENTENCE_END.exec(rest)?.index;
			// A paragraph that ended is a whole sentence also without a sign at its end.
			if (end === undefined && open) break;
			const line = clean(rest.slice(0, end === undefined ? undefined : end + 1));
			if (says(line)) return line;
			if (end === undefined) break;
			rest = rest.slice(end + 1).trim();
		}
	}
	return '';
}
