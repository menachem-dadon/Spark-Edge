// What the model thinks about now, in a few words, from the text of its thinking: the last title it wrote, or the first sentence of
// its last paragraph. No other model reads it, so it costs nothing. Only the opening of a line is a step, and code never is.
// Names in the code keep their marks (`index.html`) for the dictionary, and shown() takes them off.

// Only the end of a long thinking is read.
const TAIL = 8000;
const LONGEST = 64;
// A shorter opening says too little.
const SHORTEST = 14;
// The signs a line opens with: a list, a heading, a quote, "Step 2:".
const MARKS = /^[ \t]*(?:>[ \t]*|[-*+\u2022][ \t]+|\(?\d{1,3}[.)][ \t]+|#{1,6}[ \t]+)+/;
const NUMBER = /^(?:\*\*|__)?(?:step|phase|stage)[ \t]+\d{1,2}(?:\*\*|__)?[ \t]*[:.)\u2013\u2014-]+[ \t]*(?=\S)/i;
const POINT = /^[ \t]*(?:[-*+\u2022]|\(?\d{1,3}[.)])[ \t]+/;
const NUMBERED = /^[ \t]*\(?\d{1,3}[.)][ \t]+/;
const TITLE = /^[ \t]*(?:#{1,6}[ \t]+(.+?)[ \t]*#*|(?:(?:\d{1,3}[.)]|[-*+\u2022])[ \t]+)?\*\*(.+?)\*\*[ \t]*:?.*)$/;
// Words that open a sentence and say nothing.
const FILLER = /^(?:okay|ok|hmm+|wait|so|well|now|alright|all right|right|actually|but wait|let's see|thus|therefore|hence|also|then|and|but|yes|anyway|or(?= (?:using|simply|just|better|with|even|use|we|i|simpler|more|alternatively)\b)|oh|ah|however|first of all|note that|note)(?:[,.!:\u2026]+[ \t]*|[ \t]+)(?=\S)/i;
// Titles and sentences about the thinking itself.
const NOTHING = /^(?:(?:here(?:'s| is) )?(?:a |the |my |an )?(?:(?:detailed|suggested|step-by-step|internal|initial|quick|brief) )*(?:thinking|thought|reasoning)(?: process)?(?: (?:to|for|that|of|behind)\b.*)?|thoughts|start thinking|end of (?:thought|thinking).*|(?:let me |let's |i(?:'ll| will| need to| should) )?think(?: (?:about (?:this|it|that)|this through|it through|carefully|step[- ]by[- ]step|through (?:this|it)))*(?: (?:carefully|step[- ]by[- ]step|again|first|more|for a (?:moment|second)))?|step[- ]by[- ]step|let me see|let's go|let's start|let me start|let's begin|let me begin|here (?:we go|it is|goes)|something like (?:this|that|so)|like (?:this|so)|for example|for instance|that is|in other words|as follows|(?:the )?following|and so on|that's (?:it|all)|not sure|i(?:'m| am) not sure|(?:self-correction|self-review|refinement|self-check)(?: during (?:drafting|thought|thinking))?)$/i;

const TAG = /<(!--.*?(?:-->|$)|!doctype[^>]*>?|\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>)/gi;
const CODE = [
	/^<(?:!|\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>)/i, // a tag
	/^(?:\/\/|\/\*|\*\/|#!|@(?:media|import|keyframes|font-face)\b|#(?:include|define|pragma)\b)/, // a comment, a rule
	/[{};]\s*(?:\/\/.*|\/\*.*)?$/, /^[}\])]/, /^[[{]\s*(?:["'{[\d]|$)/, /=>/, // blocks and lists
	/^(?:import\s+[\w{*"']|from\s+[\w.]+\s+import\b|export\s+(?:default|const|function|class)\b|(?:async\s+)?def\s+\w+\s*\(|class\s+\w+\s*(?:[({:]|extends\b)|(?:async\s+)?function\s*\w*\s*\(|(?:const|let|var|int|float|double|char|bool|auto|string)\s+[\w[{][^.]*=|(?:public|private|protected|static|void)\s+\w+[\w\s<>[\]]*\(|return\s+[^.]*[([{\])}=+*;]|(?:el)?if\s*\(.*\)\s*[:{]?$|(?:if|elif|for|while|with|try|else|except)\b[^.]*:$|(?:for|while|switch|catch)\s*\(|print\s*\(|console\.\w+)/,
	/^(?:SELECT\s.+\sFROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+(?:TABLE|INDEX|VIEW)|WHERE\s+\w+\s*[=<>])/, // SQL
	/^(?:\$\s+\S|(?:npm|npx|pnpm|yarn|pip3?|git|docker|cargo|brew|apt|apt-get|sudo|curl|wget|cd|mkdir|chmod)\s+(?:-|[a-z./~][\w./~:-]*(?:\s|$)(?!\w+\s+\w+\s+\w+\s+\w+)))/, // a command
	/^[\w.$[\]'"]+\s*(?:[-+*/|&]|\/\/)?=(?!=)\s*\S/, // a value
	/^["'][\w $-]+["']\s*:/, /^(?:--)?[a-z]+(?:-[a-z]+)*\s*:\s*[^.]*;/, /^[.#]?[a-z][\w\s,.#:>-]*\{/i, // JSON, CSS
	/^[\w.$]+\([^)]*\)[;:]?$/, // a call
	/^\|.*\||^\s*:?-{3,}|^[=_*~-]{3,}$/, // a table, a rule
	/;\s*(?:do|then|done|fi)\b|^(?:fi|done|esac)$/, // a loop in a shell
	/^(?:\$\$|\\[[(]|\\begin)|^\$[^$]+\$\W*$/ // a formula
];
// What is quoted, and what is in brackets: no line is cut inside them.
const INSIDE = /"[^"]*(?:"|$)|\u201c[^\u201d]*(?:\u201d|$)|`[^`]*(?:`|$)|\([^()]*(?:\)|$)|\[[^\]]*(?:\]|$)/g;
const hide = (line: string) => line.replace(INSIDE, (part) => '\u0001'.repeat(part.length));
const TONGUE = /\s*\((?:(?:write|written|respond|reply|answer|keep it)\s+)?(?:in\s+)?(hebrew|english|arabic|russian|french|spanish|german|italian|portuguese|chinese|japanese|korean|hindi|turkish|dutch|polish|yiddish|amharic)\b[^)]*\)?/i;
const SHORT_FORM = /(?:^|[\s(])(?:e\.g|i\.e|vs|mr|mrs|ms|dr|prof|st|fig|approx|u\.s|u\.k|a\.m|p\.m|inc|ltd|jr|sr|[A-Z])$/i;
const SENTENCE_END = /[.!?:]+["'\u201d)\]*_]*(?=\s|$)|[\u3002\uFF01\uFF1F]/g;

// Two words at least: a number, a sign, a path or a name alone says nothing.
const WHOLE = /[\u3040-\u30ff\u4e00-\u9fff]{4}/;
const says = (line: string) => WHOLE.test(line) || line.split(/\s+/).filter((word) => /\p{L}{2}|^[aiAI]$/u.test(word) && !/\w[/\\]\w+[/\\.]|:\/\/|\w[=<>]\w/.test(word)).length >= 2;

// A line of code, of a table or of numbers. It is a part of the work, and says nothing about it.
export function isCode(source: string): boolean {
	const line = source.replace(MARKS, '').trim();
	if (!line) return false;
	const plain = line.replace(/^\*+|\*+$/g, '').trim();
	const bare = plain.replace(/^`+|`+$/g, '').trim();
	// "`<head>` (Title, Meta, CSS)": without its code nothing is left.
	const rest = plain.replace(/`[^`]*`/g, ' ').replace(TAG, ' ').replace(/\([^()]*\)/g, ' ');
	if (rest.trim() !== plain && !says(rest) && /[`<]/.test(plain)) return true;
	// "The code uses `x => x + 1;`" is a sentence about code.
	const open = /^`/.test(plain) && !/^`[^`]*`$/.test(plain) ? plain.replace(/`[^`]*`/g, 'x') : plain.includes('`') && !/^`/.test(plain) ? plain.replace(/`[^`]*`/g, 'x') : bare;
	if (CODE.some((sign) => sign.test(open))) return true;
	// More signs than words.
	const signs = (open.match(/[{}[\]<>=;|\\$&^*+/%]|\d/g) ?? []).length;
	return signs > 5 && signs > (open.match(/\p{L}/gu) ?? []).length * 0.6;
}

const LONG = '\u0002';
// The words alone, without the signs around them.
function clean(source: string): string {
	let line = source
		.replace(MARKS, '')
		.replace(/<(\w+)>[^<]*<\/\1>/g, ' ')
		.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/https?:\/\/\S+/g, ' ')
		// A short formula is a name, a long one is no words: "$n$", "$\\frac{1}{2}$".
		.replace(/\$([^$]+)\$/g, (_, formula: string) => (/^[\w \-+=<>,.()[\]]{1,16}$/.test(formula) ? `\`${formula}\`` : LONG))
		.replace(/\*\*|(?<!\w)__(?=\S)|(?<=\S)__(?!\w)|``+|~~|(?<!\w)\*(?=\S)|(?<=\S)\*(?!\w)/g, '')
		// "The <header> holds the logo": the name of the tag is enough.
		.replace(TAG, (_, name: string, at: number, all: string) => { const word = /^[a-z][\w-]*/i.exec(name)?.[0] ?? ''; return `${/\w/.test(all[at - 1] ?? '') ? ' ' : ''}${word}${/\w/.test(all[at + name.length + 2] ?? '') ? ' ' : ''}`; })
		.replace(/^[^\p{L}\p{N}("'\u201c$<[]+/u, '')
		.replace(/"\s*"/g, ' ')
		.replace(/\s+/g, ' ')
		.replace(/ (?=[,.;:!?)])/g, '')
		.trim();
	line = line.replace(NUMBER, '');
	for (let times = 0; times < 3 && FILLER.test(line); times++) line = line.replace(FILLER, '').replace(/^[-\u2013\u2014,\s]+/, '');
	return line.replace(/[\s.:,;]+$/, '');
}

// Where a line may end, from the best place to the worst. The first two leave a whole thought.
const ENDS: [RegExp, boolean][] = [
	[/\s*(?:;|\s[\u2013\u2014-]{1,2}(?=\s)|:(?=\s[^\u0001])|,(?=\s(?:and|but|so|or|which|who|where|while|because|since|as|then|not|i|we|it|this|that|they|the user|preferably|including|such|like|e\.g|especially|possibly|maybe|perhaps|if|with|without|using|making|ensuring|depending|even|though|although|rather|when|unless|for|to|in|on|focusing|based|given|however|therefore|thus|etc)\b)|\s(?=(?:because|since|so that|although|though|whereas|even though|but|and (?:i|we|then|it|this|the user|so)|rather than|instead of|in order to|such as|which|so (?:i|we|it|the))\b))/gi, true],
	[/,(?=\s)/g, true],
	[/\s(?=(?:in|on|at|for|with|from|by|via|using|used|based|through|during|within|between|across|about|regarding|into|as|when|if|where|while|than|and|or|that|to)\b)/gi, false],
	[/\s/g, false]
];
// "A basic, appealing page": a sign between two words of the same thing is no end.
const JOINED = /\b(?:an?|very|more|most|some|any|no|its|my|their|your|our)\s+[\w-]+$/i;
// Words that wait for the next one.
const WAITS = /[\s,;:(-]+(?:an?|the|of|to|in|on|at|for|with|from|by|and|or|but|as|is|are|be|was|were|that|this|which|my|its|their|your|our|his|her|not|no|very|more|most|if|when|what|how|why|whether|will|would|should|can|could|must|may|might|have|has|do|does|using|about|into|than|also|only|just|both|either)?$/i;
const OPENING = /^(?:since|because|as|given|while|although|though|despite|based on|considering|after|before|according to|looking at|for|in|with|from|to)\b[^,]{3,120},\s+(?=\S.{14})/i;

// A quote that lost its end gets one, and an end alone goes.
const closed = (line: string) => ((line.match(/"/g)?.length ?? 0) % 2 === 0 ? ((line.match(/`/g)?.length ?? 0) % 2 === 0 ? line : line.replace(/`/g, '')) : /^"[^\s]/.test(line) && !/\s"/.test(line) && !/"$/.test(line) ? line.slice(1) : /["\s]$/.test(line) && !/\s"\S/.test(line) ? line.replace(/"$/, '') : `${line}"`);

// The opening of a line that is too long, as it is written. Where it stops in the middle of a thought it says so.
function cut(line: string): string {
	const opens = OPENING.exec(hide(line));
	if (opens && line.length > LONGEST && !/^(?:and|or)\b/i.test(line.slice(opens[0].length)) && says(line.slice(opens[0].length))) line = line.slice(opens[0].length).replace(FILLER, '');
	if (line.length <= LONGEST) return line;
	// A quote that opens early is most of the line, so it is cut like the rest.
	const hidden = hide(line).replace(/^([^\u0001]{0,34})\u0001+/, (all, lead: string) => (all.length > LONGEST || (line[lead.length] !== '`' && line.search(/["\u201c]/) !== lead.length) ? line.slice(0, all.length) : all));
	const condition = /^(?:if|when|unless|once|until)\b/i.test(line);
	for (const [sign, whole] of ENDS) {
		let best = 0;
		for (const { index } of hidden.matchAll(sign)) {
			if (index > LONGEST) break;
			const left = line.slice(0, index);
			if (index >= (whole ? SHORTEST : LONGEST / 2) && says(left) && !(whole && JOINED.test(left)) && !(whole && WAITS.exec(left)?.[0].trim())) best = index;
		}
		if (!best) continue;
		let left = line.slice(0, best);
		for (let word = WAITS.exec(left)?.[0]; word; word = WAITS.exec(left)?.[0]) left = left.slice(0, -word.length);
		if (says(left)) return closed(left + (whole && !condition ? '' : '\u2026'));
	}
	return closed(`${line.slice(0, LONGEST)}\u2026`);
}

// A line that stops before what it is about: "The answer is:", "Common tools include:". A question inside it is not one ("what it is").
const HANGS = /\b(?:(?:i|we|they|you) (?:need|want)|is|are|was|were|be|says?|said|states?|reads|mentions?|includes?|including|contains?|shows?|suggests?|asks?|asked|asking|wants?|wants? to|needs? to|will|would|should|could|can|must|may|means|requires|has|have|attempt|proceed|namely|as follows|the following|something like|respond with|go with|start with|named|called|knowing|typically|usually|simpler|(?:would be|is|look|do|create) something|would (?:look|work|need))$/i;
const ASKS = /\b(?:what|who|whom|which|where|when|how|why|whether|if)\b/i;
const TAIL_WORD = /\s+(?:with|for|to|of|the|an?|and|or|like|as|by|from|into|in|on|at|via|using|such as|e\.g|i\.e|that)$/i;
// What the reader sees.
export const shown = (line: string) => line.replace(/`/g, '');

// What shows of one line: its opening, or nothing when it is no step.
export function openingOf(source: string): string {
	if (isCode(source)) return '';
	let line = clean(source);
	if (!says(line)) return '';
	line = line.replace(TONGUE, (_, tongue: string, at: number, all: string) => (new RegExp(`\\b${tongue}\\b`, 'i').test(all.slice(0, at)) ? '' : ` in ${tongue}`));
	// What is in brackets only adds to the line, unless too little is left without it: "Option 1 (keep it short)".
	const bare = line.replace(/\s+[([{][^()[\]{}]*(?:[)\]}]|$)/g, (part) => (/\p{L}{2}/u.test(part) ? '' : part)).replace(/[\s.:,;-]+$/, '');
	line = says(bare) ? bare : line.replace(/^(\w+ (?:\d+|[A-D]))\s*\(([^()]*)\)?/, '$1: $2');
	if (NOTHING.test(line.replace(/[!?.\u2026]+$/, ''))) return '';
	if (!ASKS.test(line)) {
		for (let times = 0; times < 3 && TAIL_WORD.test(line); times++) line = line.replace(TAIL_WORD, '');
		if (HANGS.test(line)) return '';
	}
	line = closed(cut(line)).replace(/^\((.*)\)$/, '$1');
	if (!says(line) || line.includes(LONG)) return '';
	return line.charAt(0).toUpperCase() + line.slice(1);
}

// The script most of the letters are in, to tell a draft of the answer from the thinking.
const latin = (text: string) => { const all = text.match(/\p{L}/gu)?.length ?? 0; return all > 0 && (text.match(/\p{Script=Latin}/gu)?.length ?? 0) > all / 2; };

// The step of a thinking that is still written. Only what is whole counts, so a step never changes its words. Empty while there is none.
export function stepOf(thinking: string): string {
	const from = Math.max(0, thinking.length - TAIL);
	// A piece that starts in the middle of a line loses that line.
	const text = from ? thinking.slice(thinking.indexOf('\n', from) + 1) : thinking;
	const lines = text.split('\n');
	const inLatin = latin(thinking.slice(0, 1500));
	const step = (line: string) => (line.trim() && latin(line) === inLatin ? openingOf(line) : '');
	let fenced = false;
	const code = lines.map((line) => {
		const fence = /^[ \t]*(?:[-*+][ \t]+)?(?:```|~~~)/.test(line);
		if (fence) fenced = !fenced;
		return fence || fenced || isCode(line);
	});
	// A line between two lines of code is code too. While the next one is not here, a line under code waits.
	const plain = lines.map((line, index) => (code[index] || (line.trim() && code[index - 1] && !TITLE.test(line) && (code[index + 1] || index >= lines.length - 1)) ? '' : line));
	// The paragraphs that go on after a title: the first one is about it, and the next ones are new steps.
	const goesOn = (from: number) => {
		let count = 0;
		for (let index = from; index < plain.length - 1; index++) if (/^[^\s*+#>|-]/.test(plain[index]!) && !POINT.test(plain[index]!) && !plain[index - 1]?.trim() && !plain[index + 1]!.trim() && says(plain[index]!)) count++;
		return count > 1;
	};
	const DRAFTS = /\b(?:draft|final|compos|writ|construct|generat|polish|respon|answer|output)/i;
	let late = '';
	for (let index = lines.length - 2; index >= 0; index--) {
		const found = TITLE.exec(plain[index]!);
		if (!found) continue;
		const title = step(found[1] ?? found[2] ?? '');
		if (!title) continue;
		if (!late && !DRAFTS.test(title) && goesOn(index + 1)) break;
		// The titles of the answer itself, under "4. Draft the answer", are not steps of the thinking.
		if (NUMBERED.test(plain[index]!)) return /\b(?:draft|final|compos|writ|construct|generat|polish)/i.test(title) ? title : late || title;
		late ||= title;
	}
	if (late) return late;
	// No titles: the first sentence of the last paragraph that has a whole one. A numbered point begins a paragraph.
	const paragraphs = plain.map((line) => (NUMBERED.test(line) ? `\n${line}` : line)).join('\n').split(/\n[ \t]*\n/);
	for (let index = paragraphs.length - 1; index >= 0; index--) {
		// A sentence does not go on into a point of a list.
		const parts: string[] = [];
		for (const line of paragraphs[index]!.split('\n')) if (parts.length && !POINT.test(line)) parts[parts.length - 1] += `\n${line}`; else parts.push(line);
		for (let part = 0; part < parts.length; part++) {
			const open = index === paragraphs.length - 1 && part === parts.length - 1;
			const text = parts[part]!.replace(MARKS, '').trim();
			let start = 0;
			// No sentence ends inside a name of the code: `display: grid`.
			for (const { 0: sign, index: at } of text.replace(/`[^`\n]*(?:`|$)/gm, (code) => 'x'.repeat(code.length)).matchAll(SENTENCE_END)) {
				if (sign[0] === '.' && SHORT_FORM.test(text.slice(start, at))) continue;
				// "The user asks: \"...\"" is one sentence.
				if (sign === ':' && at - start < 44 && /^\s*["\u201c]/.test(text.slice(at + 1))) continue;
				if (/["'\u201d]$/.test(sign) && /^\s+[a-z,]/.test(text.slice(at + sign.length))) continue;
				const line = step(text.slice(start, at + sign.length));
				if (line) return line;
				start = at + sign.length;
			}
			// A paragraph that ended is a whole sentence also without a sign at its end.
			const line = open ? '' : step(text.slice(start));
			if (line) return line;
		}
	}
	return '';
}
