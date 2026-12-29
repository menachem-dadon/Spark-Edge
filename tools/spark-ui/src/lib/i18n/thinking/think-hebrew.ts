// A line of an English thinking, in Hebrew. No model reads it: a small grammar knows how such lines are built, and the words are in the
// files beside it. The Hebrew says what the English says, or there is none and the line stays as the model wrote it.
import { ACTIONS, PAIRS } from './think-actions';
import { DONE, EMPTY, LINKS, NAMES, PLACES, QUALITIES, SOMETIMES, VERBS } from './think-qualities';
import { LINES, THINGS, TONGUES } from './think-things';

// whole: all of the line. part: its main sentence, without what only adds to it. none: not known, "text" is empty.
// empty: the line says nothing in English either ("Thinking process").
export type How = 'whole' | 'part' | 'none' | 'empty';
export interface Said {
	text: string;
	how: How;
}
// more: the end of the line was left out.
interface Inner extends Said { more?: boolean }

interface Action { name: string; link: string; to: string; toLink: string; alone: string; fresh: boolean }
interface Thing { one: string; many: string; male: boolean; key: string }
interface Quality { forms: string[]; more: string; clause: boolean }
interface Verb { now: string[]; past: string[]; link: string }

function table<T>(source: string, read: (value: string, key: string) => T): Map<string, T> {
	const map = new Map<string, T>();
	for (const line of source.trim().split('\n')) {
		const at = line.indexOf(' = ');
		const value = read(line.slice(at + 3).trim(), line.slice(0, at).split(' ')[0]!.replace(/_/g, ' '));
		for (const key of line.slice(0, at).split(' ')) if (!map.has(key)) map.set(key.replace(/_/g, ' '), value);
	}
	return map;
}
function readAction(value: string): Action {
	const [first = '', second = '', alone = ''] = value.split('|').map((part) => part.trim());
	const [name = '', link = ''] = first.replace(/^~/, '').split('>');
	const [to = '', toLink = ''] = second.split('>');
	return { name, link, to, toLink, alone, fresh: first.startsWith('~') };
}
const actions = table(ACTIONS, readAction);
const things = table<Thing>(THINGS, (value, key) => {
	const [one = '', many = one] = value.slice(0, -2).split(',');
	return { one, many, male: value.endsWith('m'), key };
});
const qualities = table<Quality>(QUALITIES, (value) => {
	const [forms = '', more = ''] = value.replace(/^~/, '').split(' +');
	return { forms: forms.split(','), more, clause: value.startsWith('~') };
});
const does = table<Verb>(VERBS, (value) => {
	const [forms = '', link = ''] = value.split('>');
	const [now = '', past = ''] = forms.split('|');
	return { now: now.trim().split(','), past: past.trim().split(','), link };
});
const done = table(DONE, (value) => value.split(','));
const links = table(LINKS, (value) => value);
const whole = new Map(LINES.trim().split('\n').map((line) => line.split(' = ') as [string, string]));
const empty = new Set(EMPTY);
const tongues = new Set(TONGUES);
const names = new Map(NAMES.map((name) => [name.toLowerCase(), name]));
for (const [place, value] of table(PLACES, (text) => text)) names.set(place.replaceAll(' ', '_'), value);
const LONG_PLACE = new RegExp(`\\b(?:${[...names.keys()].filter((name) => name.includes('_')).join('|').replaceAll('_', ' ')})\\b`, 'gi');
const sometimes = new Set(SOMETIMES);
// "Cleaner" and "cleanest", from "clean".
for (const [key, value] of [...qualities]) {
	if (!/^[a-z]{3,9}$/.test(key) || value.more || value.clause || /(?:ed|ing|ous|ful|ive|al|ic|er|est|less|ent|ant)$/.test(key)) continue;
	const stem = /e$/.test(key) ? key.slice(0, -1) : /[^aeiou]y$/.test(key) ? `${key.slice(0, -1)}i` : /^[^aeiou]+[aeiou][bdgmnpt]$/.test(key) ? key + key.at(-1) : key;
	for (const [end, more] of [['er', 'יותר'], ['est', 'ביותר']] as const) if (![qualities, things, actions].some((map) => map.has(stem + end))) qualities.set(stem + end, { ...value, more });
}
const pairs = new Map<string, Action>();
for (const line of PAIRS.trim().split('\n')) {
	const [keys = '', value = ''] = line.split(' = ');
	const [verbs = '', objects = ''] = keys.split(' : ');
	const action = readAction(value);
	for (const verb of verbs.split(' ')) for (const object of objects.split(' ')) {
		const plain = object.replace(/_/g, ' ');
		const key = `${verb.replace(/_/g, ' ')} ${things.get(plain)?.key ?? plain}`;
		if (!pairs.has(key)) pairs.set(key, action);
	}
}

// ---------- Hebrew ----------
const OPEN: Record<string, string> = { 'ם': 'מ', 'ן': 'נ', 'ץ': 'צ', 'ף': 'פ', 'ך': 'כ' };
const open = (word: string) => word.slice(0, -1) + (OPEN[word.at(-1)!] ?? word.at(-1)!);
const HEBREW = /^[\u0590-\u05ff]/;
// The form of a word that leans on the next one.
const AS_IS = new Set(['משתנה', 'שדה', 'מחנה', 'מחזה', 'מראה', 'מטה', 'מכסה', 'מעשה', 'עלה', 'מענה', 'מבנה', 'מקרה', 'מורה', 'קצה', 'קנה']);
function leaning(word: string, many = false): string {
	if (AS_IS.has(word)) return word;
	if (/[^י]יה$/.test(word)) return `${word.slice(0, -1)}ית`.replace('ייית', 'יית');
	return word.endsWith('ה') ? `${word.slice(0, -1)}ת` : many && word.endsWith('ים') ? word.slice(0, -1) : word;
}
const article = (text: string, known: boolean) => (/[\^~]/.test(text) ? text.replaceAll('^', known ? 'ה' : '').replaceAll('~', 'ה') : known ? `ה${text}` : text);
function agree(quality: Quality, male: boolean, many: boolean): string {
	const [he = '', she = '', they = '', theyF = ''] = quality.forms;
	if (!many) return male ? he : she;
	if (they) return male ? they : theyF;
	const stem = he.replace(/ה$/, '');
	return `${open(stem)}${male ? 'ים' : 'ות'}`;
}
// He, she, they (m), they (f).
const formOf = (forms: string[], male: boolean, many: boolean) => forms[many ? (forms.length > 3 && !male ? 3 : 2) : male ? 0 : 1]!;
const COUNT: Record<string, [string, string, string]> = {
	2: ['שני', 'שני', 'שתי'], 3: ['שלושה', 'שלושת', 'שלוש'], 4: ['ארבעה', 'ארבעת', 'ארבע'], 5: ['חמישה', 'חמשת', 'חמש'], 6: ['שישה', 'ששת', 'שש'],
	7: ['שבעה', 'שבעת', 'שבע'], 8: ['שמונה', 'שמונת', 'שמונה'], 9: ['תשעה', 'תשעת', 'תשע'], 10: ['עשרה', 'עשרת', 'עשר']
};
const NUMBERS: Record<string, string> = { two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', both: '2' };

// known: a certain one ("the file"). he: its first letter is the article.
interface Phrase { text: string; known: boolean; he: boolean; male: boolean; many: boolean; key: string; name?: boolean }
// A letter that joins the next word takes the place of its article, and stands before a foreign word with a hyphen.
function join(link: string, phrase: { text: string; he?: boolean }): string {
	if (link.length > 1) return link === 'מתחת ל' || link === 'חוץ מ' ? `${link.slice(0, -2)} ${join(link.at(-1)!, phrase)}` : `${link} ${phrase.text}`;
	if (!HEBREW.test(phrase.text)) return `${link}-${phrase.text}`;
	return link + (phrase.he && phrase.text.startsWith('ה') && 'בלכ'.includes(link) ? phrase.text.slice(1) : phrase.text);
}
const and = (text: string) => (HEBREW.test(text) ? `ו${text}` : `ו-${text}`);

// ---------- English ----------
interface Token { word: string; raw: string; owner: boolean; name: boolean }
const THE: Token = { word: 'the', raw: 'the', owner: false, name: false };
const QUOTED = /"[^"]{1,80}(?:"|$)|`[^`]{1,60}`/g;
// A name in the code stays as it is: hebrewStep() takes it out of the line and puts it back.
const KEPT = /^\W*(\u0004\d+\u0004)/;
const knows = (word: string) => things.has(word) || qualities.has(word) || links.has(word) || BESIDE[word] !== undefined || STOP.test(word) || POINT.test(word) || empty.has(word) || verbs(word).some((form) => things.has(form) || actions.has(form) || does.has(form));
function tokens(text: string, titled: boolean): Token[] {
	const list: Token[] = [];
	const quotes: string[] = [];
	const marked = text.replace(LONG_PLACE, (place) => place.replaceAll(' ', '_')).replace(QUOTED, (quote) => ` \u0001${quotes.push(quote.startsWith('`') ? quote.slice(1, -1) : quote) - 1}\u0001 `).replace(/[,;]+(?=\s|$)/g, ' , ');
	const loud = !/[a-z]/.test(text);
	const raws = marked.split(/\s+/).filter(Boolean);
	// "Marie Curie was a scientist": a line that opens with the name of a person.
	const person = !titled && raws.length > 2 && [0, 1].every((at) => /^[A-Z][a-z]+$/.test(raws[at]!) && !names.has(raws[at]!.toLowerCase()) && !knows(raws[at]!.toLowerCase())) ? 2 : 0;
	for (const [place, raw] of raws.entries()) {
		if (place < person) { list.push({ word: raw.toLowerCase(), raw, owner: false, name: true }); continue; }
		if (raw === ',') { if (list.length && list.at(-1)!.word !== ',') list.push({ word: ',', raw, owner: false, name: false }); continue; }
		const quote = /^\u0001(\d+)\u0001/.exec(raw);
		if (quote) { list.push({ word: '"', raw: quotes[Number(quote[1])]!, owner: false, name: true }); continue; }
		const kept = KEPT.exec(raw);
		if (kept) { list.push({ word: '"', raw: kept[1]!, owner: false, name: true }); continue; }
		const bare = raw.replace(/^(?:(?!-\d)[^\p{L}\p{N}$#+])+|[^\p{L}\p{N}%+#)]+$/gu, '').replace(/^(\w[^(]*)\)$/, '$1');
		if (!bare) continue;
		const owner = /(?:'s|s')$/i.test(raw.replace(/[.,:!?]+$/, ''));
		const plain = bare.replace(/'s$|'$/i, '');
		const word = plain.toLowerCase();
		const first = !list.length || /[.!?]$/.test(list.at(-1)!.raw);
		const odd = /\w[._/\\]\w|\(\)$|[a-z][A-Z]|^-?\d+(?:[.,:]\d+)*%?$|[A-Za-z]\d|\d[A-Za-z]/.test(plain) || (!loud && /^[A-Z]{2,}s?$/.test(plain));
		const capital = !titled && !first && /^[A-Z]/.test(plain) && word !== 'i';
		const single = /^[b-hj-zB-HJ-Z]$/.test(plain) && !(/^[A-D]$/.test(plain) && NUMBERED.test(list.at(-1)?.word ?? ''));
		const called = !!list.length && /^(?:called|named|titled)$/.test(list.at(-1)!.word) && !/^(?:the|a|an)$/.test(word);
		const known = things.has(word) || qualities.has(word) || links.has(word) || BESIDE[word] !== undefined || STOP.test(word) || POINT.test(word) || bases(word).some((form) => things.has(form));
		list.push({ word, raw: names.get(word) ?? plain, owner, name: names.has(word) || single || called || (odd && !known) || (capital && !known) || (!loud && sometimes.has(plain) && (capital || /^[A-Z]{2,}$/.test(plain))) });
	}
	while (list.at(-1)?.word === ',') list.pop();
	return list;
}
const MANY: Record<string, string> = { criteria: 'criterion', children: 'child', analyses: 'analysis', hypotheses: 'hypothesis', indices: 'index' };
const PAST: Record<string, string> = { wrote: 'write', written: 'write', found: 'find', got: 'get', made: 'make', gave: 'give', built: 'build', chose: 'choose', chosen: 'choose', sent: 'send', kept: 'keep', took: 'take', drew: 'draw', broke: 'break', thought: 'think', understood: 'understand', said: 'say', told: 'tell', did: 'do', went: 'go', ran: 'run', began: 'begin', met: 'meet', saw: 'see' };
// The plain forms a word may come from.
function bases(word: string): string[] {
	const list = [word];
	if (MANY[word]) list.push(MANY[word]!);
	if (/ies$/.test(word)) list.push(`${word.slice(0, -3)}y`);
	if (/(?:s|x|z|ch|sh)es$/.test(word)) list.push(word.slice(0, -2));
	if (/[^s]s$/.test(word)) list.push(word.slice(0, -1));
	return list;
}
function verbs(word: string): string[] {
	const list = bases(word);
	if (PAST[word]) list.push(PAST[word]!);
	for (const end of ['ing', 'ed']) if (word.endsWith(end) && word.length > end.length + 2) {
		const stem = word.slice(0, -end.length);
		list.push(stem, `${stem}e`);
		if (stem.at(-1) === stem.at(-2)) list.push(stem.slice(0, -1));
		if (end === 'ed' && stem.endsWith('i')) list.push(`${stem.slice(0, -1)}y`);
	}
	return list;
}
interface Found<T> { value: T; size: number; many: boolean; key: string }
function longest<T>(map: Map<string, T>, list: Token[], from: number, how: 'thing' | 'verb' | 'same'): Found<T> | undefined {
	for (let size = Math.min(5, list.length - from); size > 0; size--) {
		const part = list.slice(from, from + size);
		if (part.some((token) => token.name || token.word === ',') || part.slice(0, -1).some((token) => token.owner && token.word !== 'user')) continue;
		const words = part.map((token) => token.word);
		// The word that changes its form is the last one of a thing ("search results") and the first one of an action ("looking for").
		const ways = how === 'verb' ? verbs(words[0]!).map((first) => [first, ...words.slice(1)].join(' ')) : how === 'thing' ? bases(words.at(-1)!).map((end) => [...words.slice(0, -1), end].join(' ')) : [words.join(' ')];
		for (const way of ways) {
			const value = map.get(way);
			if (value !== undefined) return { value, size, many: way !== words.join(' '), key: way };
		}
	}
	return undefined;
}
const has = (list: Token[], at: number, sign: RegExp) => at < list.length && !list[at]!.name && sign.test(list[at]!.word);

const CONNECT = /^(?:and|or|&|plus|,)$/;
const STOP = /^(?:that|which|who|whom|whose|what|how|why|when|where|whether|if|because|since|so|while|but|then|than|is|are|was|were|be|been|can|could|should|will|would|must|may|might|not|do|does|did|has|have|had|until|unless|although|though)$/;
const POINT = /^(?:the|a|an|this|that|these|those|my|our|your|their|his|her|its|all|each|every|any|some)$/;
const IT = /^(?:it|them|this|that|these|those|things|one)$/;
// Two or more of these are meant also when one is said: "constraint check".
const OFTEN = /^(?:constraint|option|error|requirement|source|fact|assumption|step|detail|risk|data|parameter|user need)$/;
// These are of many: "book shop", "task list".
const COLLECTS = /^(?:shop|store|list|collection|gallery|catalog|factory|archive)$/;
// "Background: cream", "Buttons: deep red": a colour alone takes no article.
const COLOURS: Record<string, string> = { red: 'אדום', blue: 'כחול', green: 'ירוק', yellow: 'צהוב', orange: 'כתום', purple: 'סגול', pink: 'ורוד', brown: 'חום', black: 'שחור', white: 'לבן', gray: 'אפור', grey: 'אפור', gold: 'זהב', silver: 'כסף', cream: 'קרם', beige: "בז'", navy: 'כחול כהה', 'navy blue': 'כחול כהה', teal: 'טורקיז', turquoise: 'טורקיז', burgundy: 'בורדו', charcoal: 'אפור פחם', 'off-white': 'שבור לבן' };
const SHADES: Record<string, string> = { deep: 'עמוק', dark: 'כהה', light: 'בהיר', pale: 'בהיר', soft: 'רך', warm: 'חם', bright: 'בוהק' };
const colour = (text: string) => {
	const [, shade, name] = /^(?:(deep|dark|light|pale|soft|warm|bright) )?([a-z]+(?:[ -](?:blue|white))?)$/.exec(text.toLowerCase().replace(/[.,;]$/, '')) ?? [];
	const known = name && Object.hasOwn(COLOURS, name) ? COLOURS[name]! : '';
	return known && shade ? `${known} ${SHADES[shade]}` : known;
};
const NUMBERED = /^(?:step|stage|phase|option|case|part|constraint|rule|example|question|scenario|section|version|approach|method|idea|query|test|item|group|level|point|chapter|image|attempt)$/;

// The "and" between two qualities of one thing: "the best and most useful tool".
function between(list: Token[], at: number): boolean {
	if (at < 1 || !has(list, at, /^(?:and|or|,|but|yet)$/) || list[at - 1]!.name) return false;
	const next = list[at]!.word === ',' && has(list, at + 1, /^and$/) ? at + 2 : at + 1;
	const quality = longest(qualities, list, next, 'same');
	return !!quality && qualities.has(list[at - 1]!.word) && next + quality.size < list.length && !has(list, next + quality.size, CONNECT) && !links.has(list[next + quality.size]!.word) && !STOP.test(list[next + quality.size]!.word);
}
// One word in English, many in Hebrew.
const PLURAL = /^(?:sales|savings|damages|revenue|luggage|teeth|social media|marriage|divorce|fiber|furniture|clothe|data|dataset|people|evidence|news|metadata|performance|life|water|sky|clothes|clothing|bacteria|bicycle|bike|terminology|election|repetition|redundancy|copyright|resume|cv|outline)$/;
// Whether the line is written as a title.
let title = false;
// "the best tool", "the user's original request", "search results", "Python code", "the file index.html". Every word must be known.
function phrase(list: Token[], known = true): Phrase | undefined {
	let at = 0;
	let sure = known;
	let pointed = false;
	let here = '';
	let count = '';
	let every = '';
	let kinds: Quality[] = [];
	let name = '';
	let after = '';
	let spoken = '';
	let some = false;
	let first = false;
	let near = false;
	let alike = false;
	let paired = '';
	const chain: { thing: Thing; many: boolean; owner: boolean; key: string; kinds: Quality[] }[] = [];
	for (; at < list.length; at++) {
		const token = list[at]!;
		if (token.name) {
			const next = list[at + 1];
			if (/^\d+$/.test(token.raw) && next && !next.name && !chain.length) { count = token.raw; continue; }
			if (chain.length) after += `${after ? ' ' : ''}${token.raw}`;
			else { name += `${name ? ' ' : ''}${token.raw}`; first ||= !kinds.length; }
			continue;
		}
		const { word } = token;
		if (after) return undefined;
		// "Clear and short".
		if (kinds.length && between(list, at)) { paired = /^(?:but|yet)$/.test(word) ? 'אבל ' : 'ו'; if (has(list, at + 1, /^and$/)) at++; continue; }
		if (word === 'same' && at < list.length - 1 && !kinds.length) { alike = true; continue; }
		if (word === 'approximately' && list[at + 1]?.name && /^\d+$/.test(list[at + 1]!.raw)) { near = true; continue; }
		if (word === 'another') sure = false;
		if (word === 'one' && at === 0 && list.length > 1) { count = '1'; sure = false; continue; }
		if (word === 'enough' && at < list.length - 1) { every = 'מספיק'; sure = false; continue; }
		if (/^(?:something|anything)$/.test(word) && at === 0 && list.length === 2 && has(list, 1, /^else$/)) return { text: 'משהו אחר', known: false, he: false, male: true, many: false, key: '', name: true };
		if (/^(?:something|anything|everything)$/.test(word) && list.length === 1) return { text: word === 'everything' ? 'הכול' : 'משהו', known: word === 'everything', he: false, male: true, many: false, key: '', name: true };
		if (/^(?:something|anything)$/.test(word) && at === 0 && list.length > 1) { some = true; continue; }
		if (chain.length && token.raw === 'A' && NUMBERED.test(chain.at(-1)!.key)) { after = 'A'; continue; }
		if (/^(?:a|an)$/.test(word)) { sure = false; continue; }
		if (/^(?:the|my|our|your|their|his|her|its)$/.test(word)) { sure = pointed = true; continue; }
		if (/^(?:this|that|these|those)$/.test(word) && at < list.length - 1) { sure = pointed = true; here = word; continue; }
		if (word === 'all') { every = 'כל'; sure = pointed = true; continue; }
		if (/^(?:each|every)$/.test(word)) { every = 'כל'; sure = false; continue; }
		if (/^(?:some|several|multiple|few|many|numerous)$/.test(word) && at < list.length - 1) { every = word === 'some' ? 'some' : /^(?:many|numerous)$/.test(word) ? 'many' : 'כמה'; sure = false; continue; }
		if (/^(?:most|more|less)$/.test(word)) {
			const how = longest(qualities, list, at + 1, 'same');
			if (how && !how.value.more && !how.value.clause) { kinds.push({ ...how.value, more: { most: 'ביותר', more: 'יותר', less: 'פחות' }[word]! }); at += how.size; continue; }
			if (word === 'most') { every = 'רוב'; sure = pointed = true; continue; }
		}
		if (NUMBERS[word] && at < list.length - 1) { count = NUMBERS[word]!; if (word === 'both') sure = pointed = true; continue; }
		if (chain.length && /^[a-d]$/.test(word) && /^[A-D]$/.test(token.raw) && NUMBERED.test(chain.at(-1)!.key)) { after = token.raw; continue; }
		if (tongues.has(word) && at < list.length - 1 && !token.owner) { spoken = things.get(word)!.one; continue; }
		const thing = longest(things, list, at, 'thing');
		const quality = longest(qualities, list, at, 'same');
		// A word that is both goes with what is after it: "the original request", "the original".
		if (quality && (!thing || (quality.size >= thing.size && at + quality.size < list.length))) { kinds.push(quality.value); at += quality.size - 1; continue; }
		if (thing) {
			const owner = list[at + thing.size - 1]!.owner;
			chain.push({ thing: thing.value, many: thing.many || PLURAL.test(thing.key), owner, key: thing.key, kinds });
			kinds = [];
			at += thing.size - 1;
			continue;
		}
		if (empty.has(word)) continue;
		return undefined;
	}
	const head = kinds.length ? undefined : chain.pop();
	// "A simple SVG", "something simple".
	if (kinds.length && !chain.length && name && first) return undefined;
	if (kinds.length && !chain.length && (name || some)) return { text: `${name && sure ? 'ה-' : ''}${name || 'משהו'}${kinds.map((quality) => ` ${name && sure && !quality.clause ? 'ה' : ''}${agree(quality, true, false)}${quality.more ? ` ${quality.more}` : ''}`).join('')}`, known: sure && !some, he: !!name && sure, male: true, many: false, key: '', name: true };
	if (kinds.length) return undefined;
	if (!head) return name ? { text: `${every && every !== 'some' && every !== 'many' ? `${every} ` : ''}${name}`, known: true, he: false, male: true, many: false, key: '', name: true } : undefined;
	// "New search results": the results are new. "The original user's request" too.
	const ownKinds = chain.length === 1 && chain[0]!.owner ? chain[0]!.kinds : [];
	if (ownKinds.length && head.kinds.length) return undefined;
	kinds = ownKinds.length ? ownKinds : [...chain.flatMap((link) => link.kinds), ...head.kinds];
	if (kinds.length > 2 || chain.length > 2) return undefined;
	const { thing } = head;
	if (name && kinds.length > 1 && thing.one.includes(' ')) return undefined;
	if (/^th(?:is|at)$/.test(here) && head.many && !PLURAL.test(head.key)) return undefined;
	const own = chain.at(-1);
	const many = head.many || (!!count && count !== '1') || every === 'כמה';
	if (alike) sure = false;
	const lots = every === 'many';
	if (lots) every = '';
	if (every === 'some') every = many ? 'כמה' : '';
	if (every === 'רוב' && !many) return undefined;
	if (!pointed && !title && many && !chain.length) sure = false;
	if (kinds.some((quality) => quality.more === 'ביותר' || quality.clause)) sure = true;
	if (chain.some((link) => link.owner)) sure = true;
	const plain = many ? thing.many : thing.one;
	const counted = NUMBERED.test(head.key) && /^(?:\d+|[A-D])$/.test(after);
	if (after) sure = !counted;
	let text = '';
	if (tongues.has(head.key)) { sure = false; text = plain; }
	else if (chain.length) {
		const first = chain[0]!;
		const other = article(first.many || (!first.owner && (OFTEN.test(first.key) || COLLECTS.test(head.key))) ? first.thing.many : first.thing.one, sure);
		const middle = chain[1];
		const single = (word: string) => !/[ ^~]/.test(word);
		if (middle && (!single(middle.thing.one) || !single(plain))) return undefined;
		if (name && (middle || !single(first.thing.one) || !single(plain))) return undefined;
		const tail = name ? `${leaning(first.many ? first.thing.many : first.thing.one, first.many)} ${name}` : middle ? `${leaning(middle.many ? middle.thing.many : middle.thing.one, middle.many)} ${other}` : other;
		text = single(plain) ? `${leaning(plain, many)} ${tail}` : `${article(plain, sure)} של ${tail}`;
	} else if (name) text = /[ ^~]/.test(plain) ? `${article(plain, sure)} של ${name}` : `${leaning(plain, many)} ${name}`;
	else text = article(plain, sure);
	for (const [index, quality] of (paired ? kinds : [...kinds].reverse()).entries()) text += ` ${index ? paired : ''}${sure && !quality.clause ? 'ה' : ''}${ownKinds.length ? agree(quality, own!.thing.male, own!.many) : agree(quality, thing.male, many)}${quality.more ? ` ${quality.more}` : ''}`;
	if (spoken) text += thing.key === 'language' ? ` ${sure ? 'ה' : ''}${spoken}` : ` ${thing.key === 'translation' ? 'ל' : 'ב'}${spoken}`;
	if (after) text += ` ${after}`;
	if (alike) text = `${formOf(['אותו', 'אותה', 'אותם', 'אותן'], thing.male, many)} ${text}`;
	if (here && !alike) text += many ? ' האלה' : thing.male ? ' הזה' : ' הזאת';
	if (count && count !== '1') {
		const number = COUNT[count];
		text = `${near ? 'בערך ' : ''}${number ? (thing.male ? (sure ? number[1] : number[0]) : number[2]) : count} ${text}`;
	}
	if (count === '1' && !name) text += thing.male ? ' אחד' : ' אחת';
	if (lots) text += many ? (thing.male ? ' רבים' : ' רבות') : '';
	if (every) text = `${every} ${text}`;
	return { text, known: sure && every !== 'כמה' && every !== 'מספיק', he: sure && !every && !(count && count !== '1') && !chain.length && !name && (plain.startsWith('^') || !/[\^~]/.test(plain)), male: thing.male, many, key: thing.key };
}

interface Piece { text: string; cut: boolean }
// Where a thing ends: before what links it, before the next one, and before the rest of the sentence.
function ends(list: Token[], from: number): number {
	let at = from;
	const inner = (): boolean => { const size = longest(things, list, at, 'thing')?.size ?? 0; if (size > 2) at += size - 1; return true; };
	while (at < list.length && !(has(list, at, STOP) && !(at === from && POINT.test(list[at]!.word)) && !between(list, at)) && (!has(list, at, CONNECT) || between(list, at)) && !(at > from && longest(links, list, at, 'same')) && inner()) at++;
	return at;
}
// Links to something that only adds to the sentence. Without the others the line would say something else.
const ADDS = /^(?:based on|according to|per|after|before|prior to|during|using|via|through|by|with|without|due to|because of|as|like|such as|in accordance with|in line with|by using|by means of|with the help of|despite|instead of|rather than|except)$/;
const tongue = (token: Token | undefined) => (token && tongues.has(token.word) ? things.get(token.word)!.one : '');

// What comes after a thing or an action: "for the task", "and the structure", "in Hebrew", "to find the answer".
// What an action is done with: "a command to check the disk".
const MEANS = /^(?:tool|command|function|script|method|strategy|program|formula|query|software|application)$/;
const TO_DO = /^(?:way|step|approach|option|opportunity|permission|need|decision|plan|request|attempt|time|goal)$/;
function rest(list: Token[], known = true, start = '', nested = false): Piece | undefined {
	let text = '';
	// Whether the thing before is a certain one: the next one is as it is ("width and height").
	let certain = known;
	for (let at = 0; at < list.length; ) {
		if (has(list, at, STOP)) return { text, cut: true };
		// "An image showing two people": what the thing before does.
		const doer = at === 0 && start ? things.get(start) : undefined;
		const act = doer && /ing$/.test(list[at]!.word) && !list[at]!.name ? longest(does, list, at, 'verb') : undefined;
		if (act && at + act.size < list.length) {
			const from = at + act.size;
			const end = longest(links, list, from, 'same') ? from : ends(list, from);
			const thing = end > from ? phrase(list.slice(from, end), false) : undefined;
			const more = thing && rest(list.slice(end), thing.known, thing.key);
			if (!thing || !more || !act.value.link) return { text, cut: true };
			return { text: `${text} ש${formOf(act.value.now, doer!.male, false)} ${act.value.link === 'את' ? `${thing.known ? 'את ' : ''}${thing.text}` : join(act.value.link, thing)}${more.text}`, cut: more.cut };
		}
		const link = longest(links, list, at, 'same');
		const both = has(list, at, CONNECT);
		if (!link && !both) return undefined;
		let word = link?.key ?? list[at]!.word;
		at += link?.size ?? 1;
		if (word === ',' && has(list, at, /^(?:and|or)$/)) word = list[at++]!.word;
		const left = list.slice(at);
		if (!left.length) return undefined;
		const verb = left[0]!.name ? undefined : longest(actions, left, 0, 'verb');
		const isVerb = !!verb && opensDeed(left);
		if (both) {
			const glue = (next: string) => (word === ',' ? `, ${next}` : word === 'or' ? ` או ${next}` : ` ${and(next)}`);
			if (isVerb || (left.length === 1 && /^(?:review|check|test|verify|format|reply|answer)$/.test(left[0]!.word) && text === '' && !known)) {
				const next = deed(left, 'name', true);
				return next ? { text: text + glue(next.text), cut: next.cut } : { text, cut: true };
			}
			const end = ends(list, at);
			const next = tongue(left.length === 1 || end === at + 1 ? left[0] : undefined) || phrase(certain && !has(list, at, POINT) ? [THE, ...list.slice(at, end)] : list.slice(at, end), certain)?.text;
			if (!next) return word === ',' ? { text, cut: true } : undefined;
			text += glue(next);
			at = end;
			continue;
		}
		if (word === 'by' && left[0]!.name && /^\d+$/.test(left[0]!.raw) && left.length === 1) return { text: `${text} ב-${left[0]!.raw}`, cut: false };
		if (word === 'from' && left[0]!.name && /^[\d\u0004]/.test(left[0]!.raw) && has(left, 1, /^to$/) && left[2]?.name) { text += ` מ-${left[0]!.raw} עד ${left[2]!.raw}`; at += 3; continue; }
		const adds = ADDS.test(word);
		if (word === 'to' && verb && !POINT.test(left[0]!.word)) {
			// "The points to cover", "a command to check the disk", "use the tool to read the file".
			if (left.length === verb.size) return verb.value.toLink || text || !start || /^(?:see|check|test|verify|answer|help)$/.test(verb.key) ? { text, cut: true } : { text: ` שצריך ${verb.value.to}`, cut: false };
			const means = nested || (!text && !!start && MEANS.test(start));
			const next = deed(left, means ? 'name' : 'to', true, true);
			if (next && !text && TO_DO.test(start)) return { text: ` ${next.text}`, cut: next.cut };
			return next ? { text: `${text} ${means ? join('ל', next) : `כדי ${next.text}`}`, cut: next.cut } : { text, cut: true };
		}
		if (isVerb && /ing$/.test(left[0]!.word) && /^(?:for|by|before|after|during|without|of|in|about|on)$/.test(word)) {
			const next = deed(left, word === 'without' ? 'to' : 'name');
			if (!next) return adds ? { text, cut: true } : undefined;
			return { text: `${text} ${word === 'by' ? `על ידי ${next.text}` : join(links.get(word)!, { text: `${/^(?:before|after|during)$/.test(word) && !next.text.includes(' ') ? 'ה' : ''}${next.text}` })}`, cut: next.cut };
		}
		const ask = question(left);
		if (ask && /^(?:about|on|of)$/.test(word)) return { text: `${text} על ${ask.text}`, cut: ask.cut };
		const end = ends(list, at);
		const said = tongue(end === at + 1 ? left[0] : undefined);
		const it = end === at + 1 && has(list, at, IT);
		if (it && has(list, at, /^(?:them|these|those|things)$/)) {
			const them = { in: 'בהם', for: 'בשבילם', to: 'אליהם', with: 'איתם', about: 'עליהם', on: 'עליהם', from: 'מהם', of: 'שלהם', between: 'ביניהם', using: 'בעזרתם' }[word];
			if (!them) return undefined;
			text += ` ${them}`;
			at = end;
			continue;
		}
		const next = said ? { text: said } : it ? { text: 'זה' } : end > at ? phrase(list.slice(at, end), title && known) : undefined;
		if (!next) return adds ? { text, cut: true } : undefined;
		if ('known' in next) certain = next.known;
		text += ` ${it && word === 'for' ? 'בשביל זה' : join(link!.value, next)}`;
		at = end;
		// "Between A and B".
		if (word === 'between' && has(list, at, /^and$/)) {
			const stop = ends(list, at + 1);
			const other = phrase(list.slice(at + 1, stop), title && known);
			if (!other) return undefined;
			text += ` ${join('ל', other)}`;
			at = stop;
		}
	}
	return { text, cut: false };
}

// Words that are an action and a thing. Before one of the second list they are the thing: "search results", "answer strategy".
const AFTER_THING = /^(?:strategy|strategies|structure|format|query|queries|results?|process|options?|content|requirements?|parameters?|plan|language|steps?|names?|terms?|calls?|quality|length|style|scheme|elements?|sections?|criteria|types?|details|table|chart|summary|examples?|history|message|messages|file|files|code|text|context|list|check|point|points|note|notes|data|goal|goals|tool|tools|time|date|size)$/;
// The name of an action after its thing: "constraint check", "final output generation".
const NAMED = /^(?:analysis|assessment|evaluation|identification|determination|validation|verification|confirmation|refinement|improvement|optimization|formulation|construction|development|generation|creation|selection|execution|extraction|retrieval|calculation|computation|synthesis|integration|translation|conversion|interpretation|clarification|implementation|preparation|assembly|formatting|structuring|drafting|planning|breakdown|check|review|test|testing|correction|search|finalization|adjustment|comparison|classification|exploration|investigation|gathering|processing|handling|management|editing|writing|reading|building|design|debugging|organization|prioritization|summarization|visualization|simulation|installation|configuration|initialization|setup)$/;

// Whether a line opens with an action, when its first word may also be a thing or a quality ("answer", "plan", "open").
function opensDeed(list: Token[]): boolean {
	const verb = longest(actions, list, 0, 'verb');
	if (!verb) return false;
	if (list.length === verb.size) return !(things.has(list[0]!.word) && list.length === 1) || verb.many;
	const thing = longest(things, list, 0, 'thing');
	const quality = longest(qualities, list, 0, 'same');
	if (thing && thing.size > verb.size) return false;
	if (/^look /.test(verb.key)) return true;
	// "Revised plan", "Combined results": how the thing is.
	if (/ed$/.test(list[0]!.word) && !POINT.test(list[1]!.word)) return false;
	if (!thing && !quality) return true;
	const next = list[verb.size]!;
	if (next.name || POINT.test(next.word) || IT.test(next.word) || /^(?:some|any|every)thing$/.test(next.word)) return true;
	if (/ing$/.test(list[0]!.word)) return !(thing && (AFTER_THING.test(next.word) || links.has(next.word)));
	if (quality && !thing) return false;
	if (/^(?:review|check|test|search|draft|design|format)$/.test(list[0]!.word) && next.word === 'and' && longest(actions, list, verb.size + 1, 'verb')) return true;
	if (CONNECT.test(next.word)) return !!longest(actions, list, verb.size + 1, 'verb') && !things.has(list[verb.size + 1]?.word ?? '');
	if (links.has(next.word)) return /^(?:in|as|with|based|to|using|against|like)$/.test(next.word);
	return !AFTER_THING.test(next.word) && !NAMED.test(next.word);
}

// What is said beside an action: at the end of the Hebrew.
const BESIDE: Record<string, string> = { orderly: 'לפי הסדר', stepwise: 'שלב אחר שלב', briefly: 'בקצרה', concisely: 'בקצרה', carefully: 'בקפידה', closely: 'מקרוב', deeply: 'לעומק', thoroughly: 'ביסודיות', quickly: 'במהירות', clearly: 'בבירור', again: 'שוב', directly: 'ישירות', together: 'יחד', accurately: 'במדויק', correctly: 'נכון', properly: 'כראוי', appropriately: 'בצורה מתאימה', politely: 'בנימוס', separately: 'בנפרד', only: 'בלבד', logically: 'בצורה הגיונית', chronologically: 'לפי סדר הזמנים', strategically: 'בצורה אסטרטגית', efficiently: 'ביעילות', explicitly: 'במפורש', safely: 'בבטחה', securely: 'בצורה מאובטחת', systematically: 'בשיטתיות', completely: 'לגמרי', entirely: 'לגמרי', fully: 'במלואו', gradually: 'בהדרגה', locally: 'מקומית', dynamically: 'דינמית', strictly: 'בקפדנות', naturally: 'בצורה טבעית', independently: 'בנפרד', simultaneously: 'במקביל', recursively: 'בצורה רקורסיבית', individually: 'אחד אחד', specifically: 'במיוחד', honestly: 'בכנות', respectfully: 'בכבוד', gently: 'בעדינות', smoothly: 'בצורה חלקה', immediately: 'מיד', later: 'בהמשך', afterwards: 'אחר כך', today: 'היום', tomorrow: 'מחר', nicely: 'יפה', manually: 'ידנית', automatically: 'אוטומטית', effectively: 'ביעילות', precisely: 'במדויק', accordingly: 'בהתאם', simply: '', just: '', also: '', then: '', first: '', now: '', too: '', really: '', actually: '', definitely: '', perhaps: '', maybe: '', probably: '', next: '', finally: '', further: '', still: '', already: '', up: '', out: '', down: '', here: '', please: '', instead: 'במקום זה', twice: 'פעמיים', once: 'פעם אחת', internally: 'בראש', mentally: 'בראש' };
const FINITE = /^(?:works?|runs|functions|matches|match|meets?|looks?|feels?|handles?|covers?|exists?|uses|contains?|includes?|follows?|stays?|remains?|fits?|returns?|loads?|starts|displays|renders?|makes)$/;
const TO_USER = /^(?:give|provide|offer|show|send|tell|teach|present)$/;

function withThing(action: Action, thing: Phrase, mode: 'name' | 'to'): string {
	if (mode === 'to') {
		if (action.toLink) return `${action.to} ${join(action.toLink, thing)}`;
		return `${action.to} ${thing.known ? 'את ' : ''}${thing.text}`;
	}
	if (action.link) return `${action.name} ${join(action.link, thing)}`;
	if (action.name === '@') return thing.text;
	return `${leaning(action.name)} ${thing.text}`;
}

// An action with all that comes after it, as a noun ("בדיקת הקובץ") or as "to do" ("לבדוק את הקובץ").
function deed(source: Token[], mode: 'name' | 'to', sure = mode === 'to', nested = false): Piece | undefined {
	let beside = '';
	// "Briefly explain", "check again".
	const list = source.filter((token, at) => {
		if (token.name || BESIDE[token.word] === undefined) return true;
		if ((longest(links, source, at, 'same')?.size ?? 0) > 1) return true;
		if (longest(actions, source, Math.max(0, at - 1), 'verb')?.size === 2 && at > 0) return true;
		if (qualities.has(token.word) && at + 1 < source.length && longest(things, source, at + 1, 'thing')) return true;
		if (/^(?:first|next|further|then)$/.test(token.word) && at > 0 && !longest(actions, source, at - 1, 'verb')) return true;
		beside ||= BESIDE[token.word]!;
		return false;
	});
	if (!list.length) return undefined;
	const close = (piece: Piece | undefined): Piece | undefined => piece && { ...piece, text: `${piece.text}${beside && !piece.text.endsWith(beside) ? ` ${beside}` : ''}` };
	const words = list.map((token) => token.word);
	// "Constraint check" is "check the constraints".
	if (mode === 'name' && list.length > 1 && NAMED.test(words.at(-1)!) && !list.some((token) => CONNECT.test(token.word) || links.has(token.word))) {
		const before = list.slice(0, -1);
		const last = words.at(-1)!;
		const action = actions.get(last) ?? longest(actions, list, list.length - 1, 'verb')?.value;
		const own = longest(actions, list, 0, 'verb');
		if (action && !(own && opensDeed(list) && (before.length === 1 ? !things.has(before[0]!.word) : POINT.test(before[1]!.word) || !phrase(before)))) {
			if (before.length === 1 && tongue(before[0])) return { text: `${action.name} ${last === 'translation' ? 'ל' : 'ב'}${tongue(before[0])}`, cut: false };
			const quality = before.length === 1 ? qualities.get(before[0]!.word) : undefined;
			const male = !/[הת](?: |$)/.test(`${action.name.split(' ')[0]!} `);
			if (quality && !quality.clause) return { text: `${action.name} ${agree(quality, male, false)}`, cut: false };
			const thing = phrase(before);
			const key = thing && pairs.get(`${longest(actions, list, list.length - 1, 'verb')?.key} ${thing.key}`);
			if (thing) return { text: withThing(key ?? action, before.length === 1 && OFTEN.test(before[0]!.word) ? phrase([{ ...before[0]!, word: `${before[0]!.word}s` }])! : thing, 'name'), cut: false };
		}
	}
	const first = longest(actions, list, 0, 'verb');
	if (!first || !(sure || opensDeed(list))) return undefined;
	const all: Found<Action>[] = [first];
	let at = first.size;
	// "Review, refine and send the answer".
	while (has(list, at, CONNECT)) {
		const from = at + (list[at]!.word === ',' && has(list, at + 1, /^and$/) ? 2 : 1);
		const next = longest(actions, list, from, 'verb');
		if (!next || all.length > 2 || (from < list.length && !opensDeed(list.slice(from)) && things.has(list[from]!.word))) break;
		all.push(next);
		at = from + next.size;
	}
	const last = all.at(-1)!;
	const say = (action: Action) => (mode === 'to' ? (first.key === 'do' ? 'לעשות' : action.to) : action.name);
	const bare = (action: Action) => (mode === 'name' && action.alone && !action.alone.includes(' ') ? action.alone : say(action));
	const alone = () => all.map(({ value }, index) => (index === 0 ? '' : index === all.length - 1 ? ' ' : ', ') + (index && index === all.length - 1 ? and(bare(value)) : bare(value))).join('');
	const left = list.slice(at);
	if (!left.length) return close({ text: all.length > 1 ? alone() : mode === 'name' && first.value.alone ? first.value.alone : say(first.value), cut: false });

	// "Try to find", "decide to use".
	if (has(left, 0, /^to$/) && longest(actions, left, 1, 'verb') && !POINT.test(left[1]!.word)) {
		const next = deed(left.slice(1), 'to');
		const word = { try: 'ניסיון', decide: 'החלטה', continue: 'המשך', start: 'התחלה', begin: 'התחלה', plan: 'תכנון', 'try out': 'ניסיון', attempt: 'ניסיון', proceed: 'המשך', remember: 'לזכור', ensure: 'הקפדה', 'make sure': 'הקפדה', 'make certain': 'הקפדה', choose: 'בחירה', prepare: 'הכנה', aim: 'שאיפה' }[first.key];
		if (all.length > 1) return undefined;
		if (word) return next && close({ text: `${mode === 'name' || word === 'הקפדה' ? (mode === 'to' ? 'להקפיד' : word) : first.value.to} ${next.text}`, cut: next.cut });
		if (left.length > 2 && !/^(?:search|look|wait|read|review)$/.test(first.key)) return undefined;
	}
	// "Avoid using", "start by checking", "keep checking".
	if (/ing$/.test(left[0]!.word) && !left[0]!.name && longest(actions, left, 0, 'verb') && opensDeed(left) && all.length === 1) {
		const next = deed(left, 'name');
		if (!next) return undefined;
		const link = mode === 'to' ? first.value.toLink : first.value.link;
		const named = { text: next.text };
		return close({ text: link ? `${say(first.value)} ${join(link, named)}` : mode === 'name' ? `${leaning(first.value.name)} ${next.text}` : `${first.value.to} ${next.text}`, cut: next.cut });
	}
	// "Check whether the file exists", "explain how to use it", "make sure that the answer is correct".
	const inner = question(left) ?? (has(left, 0, /^that$/) && left.length > 2 ? about(clause(left.slice(1))) : undefined);
	if (inner) {
		const name = /^(?:צפייה|מעבר)$/.test(first.value.name) ? (mode === 'to' ? 'לבדוק' : 'בדיקה') : mode === 'to' ? first.value.to : first.value.name === 'הבטחה' ? 'וידוא' : first.value.name;
		return all.length > 1 ? undefined : close({ text: `${mode === 'to' && first.value.to === 'להבטיח' ? 'לוודא' : name} ${inner.text}`, cut: inner.cut });
	}
	if (has(left, 0, /^(?:that|if|whether|what|how|why|which|who|where|when)$/) && left.length > 1) return undefined;
	// "Make sure the answer is correct".
	if (/^(?:ensure|make sure|make certain|verify|confirm|assume|check|guarantee)$/.test(first.key) && left.some((token, index) => index > 0 && !token.name && STOP.test(token.word))) {
		const said = about(clause(left));
		if (said) return close({ text: `${mode === 'to' ? (first.value.to === 'להבטיח' ? 'לוודא' : first.value.to) : first.value.name === 'הבטחה' ? 'וידוא' : first.value.name} ${said.text}`, cut: said.cut });
		return undefined;
	}

	// "Ensure the table and the chart work correctly".
	if (/^(?:ensure|make sure|make certain|verify|confirm|check|guarantee)$/.test(first.key) && left.some((token, index) => index > 0 && !token.name && FINITE.test(token.word) && !POINT.test(left[index - 1]!.word))) {
		const said = about(clause(left));
		if (said && !said.cut) return close({ text: `${mode === 'to' ? (first.value.to === 'להבטיח' ? 'לוודא' : first.value.to) : first.value.name === 'הבטחה' ? 'וידוא' : first.value.name} ${said.text}`, cut: false });
	}

	let end = longest(links, left, 0, 'same') && !POINT.test(left[0]!.word) ? 0 : ends(left, 0);
	let object = left.slice(0, end);
	// "Give the user a short answer".
	let whom = '';
	if (TO_USER.test(first.key) && all.length === 1) {
		const user = has(left, 0, /^the$/) && has(left, 1, /^user$/) && !left[1]!.owner ? 2 : has(left, 0, /^(?:them|user)$/) && !left[0]!.owner ? 1 : 0;
		const rest_ = left.slice(user);
		const how = user ? (question(rest_) ?? (has(rest_, 0, /^that$/) ? about(clause(rest_.slice(1))) : undefined)) : undefined;
		if (how) return close({ text: `${/^(?:tell|show)$/.test(first.key) ? (mode === 'to' ? 'להסביר' : 'הסבר') : say(first.value)} למשתמש ${how.text}`, cut: how.cut });
		if (user && has(rest_, 0, STOP)) return undefined;
		if (user && user < end) { whom = ' למשתמש'; object = left.slice(user, end); }
	}
	// "Ask the user for the file", "ask the user".
	if (first.key === 'ask' && has(left, 0, /^the$/) && has(left, 1, /^user$/) && !left[1]!.owner) {
		if (left.length === 2) return close({ text: mode === 'to' ? 'לשאול את המשתמש' : 'שאלה למשתמש', cut: false });
		if (has(left, 2, /^for$/)) {
			const what = phrase(left.slice(3, ends(left, 3)), false);
			return what && close({ text: `${mode === 'to' ? 'לבקש' : 'בקשת'} ${what.text} מהמשתמש`, cut: ends(left, 3) < left.length });
		}
		const what = question(left.slice(2));
		return what && close({ text: `${mode === 'to' ? 'לשאול את המשתמש' : 'שאלה למשתמש'} ${what.text}`, cut: what.cut });
	}
	const { fresh } = last.value;
	const pronoun = object.length === 1 && IT.test(object[0]!.word) && !object[0]!.name;
	let bent = '';
	let thing = object.length && !pronoun ? phrase(object, !fresh) : undefined;
	if (object.length && !pronoun && !thing) {
		// "Keep the answer short", "make the code simpler".
		let kept: Phrase | undefined;
		let how = '';
		let split = object.length - 1;
		if (/^(?:keep|make)$/.test(first.key) && all.length === 1) for (; split > 0 && !how; split--) {
			kept = phrase(object.slice(0, split));
			const quality = kept && state(object, split, kept.male, kept.many);
			if (quality && split + quality.size === object.length) { how = quality.text; split++; }
		}
		if (!kept || !how) return undefined;
		thing = phrase(object.slice(0, split).filter((token) => !POINT.test(token.word)), first.key === 'make');
		if (!thing) return undefined;
		if (first.key === 'make') bent = `${mode === 'to' ? 'להפוך את' : 'הפיכת'} ${thing.text} ל${how}`;
		else thing = { ...thing, text: `${thing.text} ${how}`, known: false, he: false };
	}
	// "Check the text for errors" looks for the errors.
	if (thing && all.length === 1 && has(left, end, /^for$/) && /^(?:check|scan|review|examine|inspect|search|analyze|read|test|double-check)$/.test(first.key)) {
		const stop = ends(left, end + 1);
		const wanted = phrase(left.slice(end + 1, stop), false);
		if (!wanted) return undefined;
		if (/^(?:clarity|accuracy|correctness|completeness|consistency|readability|relevance|quality|coherence|spelling|grammar|safety|security|performance)$/.test(wanted.key)) return close({ text: `${mode === 'to' ? 'לבדוק את' : 'בדיקת'} ${phrase([THE, ...left.slice(end + 1, stop)])!.text} של ${thing.text}`, cut: stop < left.length });
		return close({ text: `${mode === 'to' ? 'לחפש' : 'חיפוש'} ${wanted.text} ${join('ב', thing)}`, cut: stop < left.length });
	}
	const after = left.slice(end);
	const versus = thing && first.key === 'compare' && has(after, 0, /^(?:with|to|against)$/);
	if (versus) after[0] = { ...after[0]!, word: 'against' };
	if (/^(?:sort|group|order|organize|filter|rank|arrange|categorize|classify)$/.test(first.key) && has(after, 0, /^by$/)) after[0] = { ...after[0]!, word: 'per' };
	const tail = rest(after, thing ? thing.known : !fresh, thing?.key, nested);
	if (!tail) return undefined;
	if (!thing) {
		if (!pronoun && !tail.text) return undefined;
		const link = mode === 'to' ? first.value.toLink : first.value.link;
		const it = mode === 'to' && pronoun ? ` ${has(object, 0, /^(?:them|these|those|things)$/) ? (link ? ({ ב: 'בהם', ל: 'להם', על: 'עליהם', אחרי: 'אחריהם', בין: 'ביניהם' }[link] ?? join(link, { text: 'זה' })) : 'אותם') : link ? join(link, { text: 'זה' }) : 'את זה'}` : '';
		return close({ text: `${all.length > 1 ? alone() : say(first.value)}${it}${tail.text}`, cut: tail.cut });
	}
	const special = (found: Found<Action>) => versus ? { ...found.value, link: '', toLink: '' } : pairs.get(`${found.key} ${thing!.key}`) ?? found.value;
	let text = bent;
	if (!text && all.length === 1) {
		const action = special(first);
		// What is made, given or looked for is not known yet.
		const again = action.fresh !== fresh && !has(object, 0, /^(?:the|this|that|these|those|my|our|your|their)$/) ? phrase(object, !action.fresh) : undefined;
		text = withThing(action, again ?? thing, mode);
	} else if (!text) {
		const parts = all.map((found) => special(found));
		const same = parts.every((part) => (mode === 'to' ? part.toLink : part.link) === (mode === 'to' ? parts[0]!.toLink : parts[0]!.link));
		if (new Set(parts.map((part) => part.name)).size < parts.length) text = withThing(parts[0]!, thing, mode);
		else if (same) {
			const names = parts.map((part, index) => (index === 0 ? '' : index === parts.length - 1 ? ' ' : ', ') + (index && index === parts.length - 1 ? and(say(part)) : say(part))).join('');
			const link = mode === 'to' ? parts[0]!.toLink : parts[0]!.link || 'של';
			text = link ? `${names} ${join(link, thing)}` : withThing({ ...parts[0]!, to: names }, thing, 'to');
		} else text = `${parts.slice(0, -1).map(bare).join(', ')} ${and(withThing(parts.at(-1)!, thing, mode))}`;
	}
	return close({ text: `${text}${tail.text}${whom}`, cut: tail.cut });
}

// ---------- sentences ----------
interface Subject { text: string; he: boolean; male: boolean; many: boolean; size: number; user?: boolean }
const about = (said: Piece | undefined) => said && { ...said, text: `ש${HEBREW.test(said.text) ? '' : '-'}${said.text}` };
const SKIP = /^(?:now|also|just|simply|again|probably|likely|currently|really|actually|clearly|already|still|apparently|then|basically|essentially|therefore|thus)$/;

function subject(list: Token[]): Subject | undefined {
	if (has(list, 0, /^(?:it|this|that)$/) && (has(list, 1, STOP) || longest(does, list, 1, 'verb') || has(list, 1, SKIP) || has(list, 1, /^(?:seems|looks|appears|sounds)$/))) return { text: 'זה', he: false, male: true, many: false, size: 1 };
	if (has(list, 0, /^who$/)) return { text: 'מי', he: false, male: true, many: false, size: 1 };
	if (has(list, 0, /^they$/)) return { text: 'הם', he: false, male: true, many: true, size: 1 };
	if (has(list, 0, /^s?he$/)) return { text: list[0]!.word === 'he' ? 'הוא' : 'היא', he: false, male: list[0]!.word === 'he', many: false, size: 1 };
	const user = has(list, 0, /^(?:the|this|our)$/) ? 1 : 0;
	if (has(list, user, /^user$/) && !list[user]!.owner && list.length > user + 1 && !longest(things, list, user, 'thing')!.key.includes(' ') && !CONNECT.test(list[user + 1]!.word)) return { text: 'המשתמש', he: true, male: true, many: false, size: user + 1, user: true };
	for (let size = 1; size < list.length; size++) {
		// "Commands like curl".
		if (has(list, size, /^like$/)) continue;
		if (!has(list, size, STOP) && !has(list, size, SKIP) && !longest(does, list, size, 'verb') && !has(list, size, /^(?:says?|said|states?|asks?|seems?|looks?|appears?|sounds?)$/)) continue;
		if ((has(list, size - 1, POINT) && list[size - 1]!.raw !== 'A') || (qualities.has(list[size - 1]!.word) && !things.has(list[size - 1]!.word))) continue;
		if (has(list, size, /^(?:that|which|who|if|so|because)$/)) return undefined;
		const own = list.slice(0, size);
		let split = 0;
		while (split < own.length && !longest(links, own, split, 'same') && !has(own, split, CONNECT)) split++;
		const thing = split ? phrase(own.slice(0, split), true) : undefined;
		if (!thing) continue;
		const tail = rest(own.slice(split), thing.known, thing.key);
		if (!tail || tail.cut) continue;
		const joined = own.slice(split).some((token) => token.word === 'and');
		const other = joined ? phrase(own.slice(own.findIndex((token) => token.word === 'and') + 1)) : undefined;
		return { text: thing.text + tail.text, he: thing.he, male: thing.male || (!!other && !other.name && other.male), many: thing.many || joined, size };
	}
	return undefined;
}

// "Written by the user": who did it.
const by = (list: Token[]) => (has(list, 0, /^by$/) ? [{ ...list[0]!, word: 'by someone' }, ...list.slice(1)] : list);

// "Too long", "very clear", "more detailed".
function how_is(list: Token[], at: number): Found<Quality> | undefined {
	const more = has(list, at, /^(?:too|very|more|less|so|quite|fairly|really|rather|also|still)$/) ? { too: 'מדי', very: 'מאוד', more: 'יותר', less: 'פחות', so: 'כל כך' }[list[at]!.word] ?? '' : undefined;
	const found = longest(qualities, list, more === undefined ? at : at + 1, 'same');
	if (more === undefined || !found) return found;
	return found.value.clause || (more && found.value.more) ? undefined : { ...found, size: found.size + 1, value: { ...found.value, more: more || found.value.more } };
}
// "Friendly and professional", after "is" and "should be".
function state(list: Token[], at: number, male: boolean, many: boolean): { text: string; size: number } | undefined {
	const one = how_is(list, at);
	if (!one || one.value.clause) return undefined;
	const say = (quality: Quality) => `${agree(quality, male, many)}${quality.more ? ` ${quality.more}` : ''}`;
	let text = say(one.value);
	let end = at + one.size;
	while (has(list, end, /^(?:and|but|,|or)$/)) {
		const from = has(list, end, /^,$/) && has(list, end + 1, /^(?:and|but)$/) ? end + 2 : end + 1;
		const next = how_is(list, from);
		if (!next || next.value.clause || (from + next.size < list.length && !has(list, from + next.size, CONNECT) && !has(list, from + next.size, STOP) && !longest(links, list, from + next.size, 'same'))) break;
		const word = list[from - 1]!.word;
		text += word === ',' ? `, ${say(next.value)}` : word === 'and' ? ` ${and(say(next.value))}` : ` ${word === 'or' ? 'או' : 'אבל'} ${say(next.value)}`;
		end = from + next.size;
	}
	return { text, size: end - at };
}

// What may be an action itself: "the best way is using a loop".
const MANNER = /^(?:approach|way|option|solution|method|idea|step|alternative|goal|plan|answer|choice|fix|trick|strategy|challenge|key|problem|task|part|technique|practice|suggestion|command|tool|focus|priority|aim|objective)$/;
// "The file is missing", "the tool returned an error", "there is no answer", "the user wants to fix the code".
function clause(source: Token[]): Piece | undefined {
	let list = source;
	// "All of the options are valid", "none of them", "either option works".
	if (has(source, 0, /^(?:all|both|two|three|some|most|each|none)$/) && has(source, 1, /^of$/) && has(source, 2, /^(?:the|these|my|our)$/)) {
		const none = has(source, 0, /^none$/);
		if (none) {
			const said = clause([{ ...source[0]!, word: 'no' }, ...source.slice(3)]);
			return said;
		}
		if (has(source, 0, /^(?:all|both|most)$/)) list = source = [source[0]!, ...source.slice(2)];
		else return undefined;
	}
	// "No option is correct": "אף אפשרות לא נכונה".
	if (has(source, 0, /^(?:no|neither)$/) && source.length > 2) {
		const end = source.findIndex((token, at) => at > 1 && (has(source, at, /^(?:is|are|was|were)$/) || !!longest(does, source, at, 'verb')));
		if (end < 0) return undefined;
		const one = source.slice(1, end).map((token, at, all) => (at === all.length - 1 && /s$/.test(token.word) && things.has(token.word.replace(/s$/, '')) ? { ...token, word: token.word.replace(/s$/, '') } : token));
		const said = clause([{ ...THE, word: 'a' }, ...one, ...(has(source, end, /^(?:is|are|was|were)$/) ? [{ ...source[end]!, word: /^w/.test(source[end]!.word) ? 'was' : 'is' }, { ...THE, word: 'not' }, ...source.slice(end + 1)] : [{ ...THE, word: 'does' }, { ...THE, word: 'not' }, ...source.slice(end)])]);
		return said && { text: `אף ${said.text}`, cut: said.cut };
	}
	// "The file might be missing": the sentence without the doubt, and the doubt before it.
	const doubt = source.findIndex((token, at) => at > 0 && at < 8 && !token.name && /^(?:might|may|could)$/.test(token.word));
	// "There seems to be a problem".
	if (has(source, 0, /^there$/) && has(source, 1, /^(?:seems?|appears?)$/) && has(source, 2, /^to$/) && has(source, 3, /^be$/)) {
		const said = about(clause([source[0]!, { ...source[1]!, word: 'is' }, ...source.slice(4)]));
		return said && { text: `נראה ${said.text}`, cut: said.cut };
	}
	if (doubt > 0 && doubt + 1 < source.length && !source.slice(0, doubt).some((token) => !token.name && STOP.test(token.word))) {
		const plain = source.filter((_, at) => at !== doubt).map((token, at) => (at === doubt && token.word === 'be' ? { ...token, word: 'is' } : token));
		const said = has(plain, doubt, /^have$/) ? undefined : clause(plain);
		return said && { text: `ייתכן ${about(said)!.text}`, cut: said.cut };
	}
	if (has(list, 0, /^there$/) && has(list, 1, /^(?:is|are|was|were)$/)) {
		const none = has(list, 2, /^(?:no|not)$/);
		const from = none ? (has(list, 3, /^any$/) ? 4 : 3) : 2;
		const end = ends(list, from);
		const thing = phrase(list.slice(from, end), false);
		const tail = thing && rest(list.slice(end), true, thing.key);
		const past = has(list, 1, /^w/);
		return thing && tail ? { text: `${past ? `${none ? 'לא ' : ''}${thing.many ? 'היו' : thing.male ? 'היה' : 'הייתה'}` : none ? 'אין' : 'יש'} ${thing.text}${tail.text}`, cut: tail.cut } : undefined;
	}
	const who = subject(list);
	if (!who) return undefined;
	let at = who.size;
	while (has(list, at, SKIP)) at++;
	if (who.user) {
		const said = userSays(list.slice(at).filter((token) => token.name || !SKIP.test(token.word)));
		if (said) return { text: `${who.text} ${said.text}`, cut: said.cut };
	}
	if (has(list, at, /^(?:seems?|looks?|appears?|sounds?)$/)) {
		const from = has(list, at + 1, /^to$/) && has(list, at + 2, /^be$/) ? at + 3 : at + 1;
		const quality = state(list, from, who.male, who.many);
		const tail = quality && rest(list.slice(from + quality.size));
		return tail && { text: `${who.text} ${formOf(['נראה', 'נראית', 'נראים', 'נראות'], who.male, who.many)} ${quality!.text}${tail.text}`, cut: tail.cut };
	}
	// "The best way would be to use a loop" is said as it is.
	if (has(list, at, /^(?:would|will|could|might)$/) && has(list, at + 1, /^be$/) && (has(list, at + 2, /^to$/) || (/ing$/.test(list[at + 2]?.word ?? '') && opensDeed(list.slice(at + 2))))) return clause([...list.slice(0, at), { ...list[at]!, word: 'is' }, ...list.slice(at + 2)]);
	if (has(list, at, /^(?:will|would)$/) && has(list, at + 1, /^be$/) && at + 2 < list.length) {
		const quality = state(list, at + 2, who.male, who.many);
		const end = quality ? at + 2 + quality.size : ends(list, at + 2);
		const thing = quality ? undefined : phrase(list.slice(at + 2, end));
		const tail = rest(list.slice(end));
		if (!tail || !(quality || thing)) return undefined;
		const [male, many] = thing && who.text === 'זה' ? [thing.male, thing.many] : [who.male, who.many];
		return { text: `${who.text === 'זה' && !male ? 'זאת' : who.text} ${formOf(['יהיה', 'תהיה', 'יהיו', 'יהיו'], male, many)} ${quality?.text ?? thing!.text}${tail.text}`, cut: tail.cut };
	}
	let past = false;
	let not = false;
	let been = false;
	if (has(list, at, /^(?:is|are|was|were)$/)) { past = /^w/.test(list[at]!.word); been = true; at++; }
	else if (has(list, at, /^(?:has|have|had)$/)) {
		if (has(list, at + 1, /^been$/)) { past = been = true; at += 2; }
		else if (at + 1 < list.length && (/ed$/.test(list[at + 1]!.word) || PAST[list[at + 1]!.word]) && longest(does, list, at + 1, 'verb')) { past = true; at++; }
		else {
			// "The file has errors".
			const none = has(list, at + 1, /^no$/);
			const end = ends(list, at + (none ? 2 : 1));
			const thing = phrase(list.slice(at + (none ? 2 : 1), end), false);
			const tail = thing && rest(list.slice(end));
			if (thing && tail) return { text: `${none ? 'אין' : 'יש'} ${join('ל', { text: who.text, he: who.he })} ${thing.text}${tail.text}`, cut: tail.cut };
			past = true;
			at++;
		}
	} else if (has(list, at, /^(?:do|does|did)$/) && has(list, at + 1, /^not$/)) { past = list[at]!.word === 'did'; not = true; at += 2; }
	else if (has(list, at, /^(?:should|must|needs?|has)$/) && (has(list, at + 1, /^be$/) || (has(list, at + 1, /^to$/) && has(list, at + 2, /^be$/)))) {
		at += has(list, at + 1, /^be$/) ? 2 : 3;
		const quality = state(list, at, who.male, who.many);
		const must = `${who.text} ${who.many ? (who.male ? 'צריכים' : 'צריכות') : who.male ? 'צריך' : 'צריכה'} להיות`;
		if (!quality) {
			const end = longest(links, list, at, 'same') ? at : ends(list, at);
			const thing = end > at ? phrase(list.slice(at, end)) : undefined;
			const tail = end === at || thing ? rest(list.slice(end)) : undefined;
			return tail && (thing || tail.text) ? { text: `${must}${thing ? ` ${thing.text}` : ''}${tail.text}`, cut: tail.cut } : undefined;
		}
		const tail = rest(list.slice(at + quality.size)) ?? (has(list, at + quality.size, CONNECT) ? { text: '', cut: true } : undefined);
		return tail && { text: `${must} ${quality.text}${tail.text}`, cut: tail.cut };
	} else if (has(list, at, /^(?:should|must|can|cannot)$/) || (has(list, at, /^(?:needs?|has|have)$/) && has(list, at + 1, /^to$/))) {
		// "The answer should include a table".
		const can = has(list, at, /^can/);
		const none = has(list, at, /^cannot$/) || has(list, at + 1, /^not$/);
		const from = at + (has(list, at + 1, /^(?:not|to)$/) ? 2 : 1);
		const next = deed(has(list, from, /^(?:include|contain)$/) ? [{ ...list[from]!, word: 'contain' }, ...list.slice(from + 1)] : list.slice(from), 'to');
		return next && { text: `${who.text} ${none ? 'לא ' : ''}${formOf(can ? ['יכול', 'יכולה', 'יכולים', 'יכולות'] : ['צריך', 'צריכה', 'צריכים', 'צריכות'], who.male, who.many)} ${next.text}`, cut: next.cut };
	}
	if (has(list, at, /^not$/)) { not = true; at++; }
	while (has(list, at, SKIP) || has(list, at, /^(?:quite|indeed)$/)) at++;
	if (at >= list.length) return undefined;
	// "The server is not responding" is what it does now.
	const now = been && /ing$/.test(list[at]!.word) && !list[at]!.name && !qualities.has(list[at]!.word) && !things.has(list[at]!.word) && !list.slice(0, who.size).some((token) => MANNER.test(token.word)) && !!longest(does, list, at, 'verb');
	if (now) been = false;
	const no = not ? 'לא ' : '';
	const was = past ? `${who.many ? 'היו' : who.male ? 'היה' : 'הייתה'} ` : '';
	if (been) {
		// "Was created", then "is missing", then "is a file".
		const made = longest(done, list, at, 'same');
		const quality = how_is(list, at);
		const is = was || (/^(?:זה|הם|הוא|היא)$/.test(who.text) ? '' : `${who.many ? (who.male ? 'הם' : 'הן') : who.male ? 'הוא' : 'היא'} `);
		// "The problem is that the list is empty".
		if (has(list, at, /^that$/) && list.length > at + 2) {
			const said = about(clause(list.slice(at + 1)));
			if (said) return { text: `${who.text} ${is}${no}${said.text}`, cut: said.cut };
		}
		// "The answer is no", "the best option is the second one", "the function is called add".
		if (at === list.length - 1 && has(list, at, /^(?:yes|no|zero|true|false)$/)) return { text: `${who.text} ${is}${no}${{ yes: 'כן', no: 'לא', zero: 'אפס', true: 'נכון', false: 'לא נכון' }[list[at]!.word]}`, cut: false };
		if (at === list.length - 3 && has(list, at, /^the$/) && has(list, at + 2, /^one$/) && qualities.has(list[at + 1]!.word)) {
			const one = qualities.get(list[at + 1]!.word)!;
			return { text: `${who.text} ${is}${no}ה${agree(one, who.male, who.many)}${one.more ? ` ${one.more}` : ''}`, cut: false };
		}
		if (has(list, at, /^(?:called|named)$/) && list[at + 1]?.name) return { text: `${who.text} ${no}${formOf(['נקרא', 'נקראת', 'נקראים', 'נקראות'], who.male, who.many)} ${list.slice(at + 1).map((token) => token.raw).join(' ')}`, cut: false };
		if (made && past) {
			const tail = rest(by(list.slice(at + made.size)));
			return tail && { text: `${who.text} ${no}${formOf(made.value, who.male, who.many)}${tail.text}`, cut: tail.cut };
		}
		if (quality?.key === 'missing' && at + 1 < list.length && !has(list, at + 1, STOP) && !links.has(list[at + 1]!.word)) {
			const end = ends(list, at + 1);
			const thing = phrase(list.slice(at + 1, end), false);
			const tail = thing && rest(list.slice(end));
			return thing && tail ? { text: `${join('ב', who)} ${agree(quality.value, thing.male, thing.many)} ${thing.text}${tail.text}`, cut: tail.cut } : undefined;
		}
		// "The best way is to use a loop", "another option is using a loop".
		const doing = /ing$/.test(list[at]!.word) && !list[at]!.name && list.slice(0, who.size).some((token) => MANNER.test(token.word)) && opensDeed(list.slice(at));
		if ((has(list, at, /^to$/) && longest(actions, list, at + 1, 'verb')) || doing) {
			const next = doing ? deed(list.slice(at), 'name', true) : deed(list.slice(at + 1), 'to', true);
			return next && { text: `${who.text} ${was || (who.text === 'זה' ? '' : `${who.many ? (who.male ? 'הם' : 'הן') : who.male ? 'הוא' : 'היא'} `)}${no}${next.text}`, cut: next.cut };
		}
		const paired = quality && !quality.value.clause && has(list, at + quality.size, CONNECT) ? state(list, at, who.male, who.many) : undefined;
		if (paired && paired.size > quality!.size) {
			const tail = rest(list.slice(at + paired.size));
			if (tail) return { text: `${who.text} ${was && not ? `לא ${was}` : no + was}${paired.text}${tail.text}`, cut: tail.cut };
		}
		if (quality) {
			const next = at + quality.size;
			const tail = next >= list.length || has(list, next, STOP) || has(list, next, CONNECT) || longest(links, list, next, 'same') || has(list, next, /^enough$/) ? (rest(by(list.slice(has(list, next, /^enough$/) ? next + 1 : next))) ?? (has(list, next, CONNECT) ? { text: '', cut: true } : undefined)) : undefined;
			if (tail) return { text: `${who.text} ${was && not ? `לא ${was}` : no + was}${has(list, next, /^enough$/) ? 'מספיק ' : ''}${agree(quality.value, who.male, who.many).replace(/^ש/, quality.value.clause ? '' : 'ש')}${quality.value.more ? ` ${quality.value.more}` : ''}${tail.text}`, cut: tail.cut };
		}
		if (tongue(list[at]) && at === list.length - 1) return { text: `${who.text} ${no}${tongue(list[at])}`, cut: false };
		const what = has(list, at, /^what$/) ? question(list.slice(at)) : undefined;
		if (what) return { text: `${who.text} ${no}${what.text.replace(/^מה (?=ה)/, 'מה ש')}`, cut: what.cut };
		if (longest(links, list, at, 'same')) {
			const tail = rest(list.slice(at));
			// "The file is in the folder", "the answer is in Hebrew".
			const lies = has(list, at, /^(?:in|on|at|under|inside|within|above|below|behind|near)$/) && (has(list, at + 1, /^(?:the|an?|this|that|these|my|your|their|line|section|step|front)$/) || (!!list[at + 1]?.name && !/^(?:[KMGT]?i?B|bytes?)$/.test(list[at + 1]!.raw)));
			return tail?.text ? { text: `${who.text} ${was || (/^(?:זה|הם|הוא|היא)$/.test(who.text) || tongues.has(list[at + 1]?.word ?? '') ? '' : lies ? `${not ? '' : `${formOf(['נמצא', 'נמצאת', 'נמצאים', 'נמצאות'], who.male, who.many)} `}` : `${who.many ? (who.male ? 'הם' : 'הן') : who.male ? 'הוא' : 'היא'} `)}${no}${lies && not && !was ? `${formOf(['נמצא', 'נמצאת', 'נמצאים', 'נמצאות'], who.male, who.many)} ` : ''}${tail.text.trim()}`.replace(/  +/g, ' '), cut: tail.cut } : undefined;
		}
		const end = ends(list, at);
		const thing = phrase(list.slice(at, end), true);
		const tail = thing && rest(list.slice(end), thing.known, thing.key);
		if (!thing || !tail) return undefined;
		if (who.text === 'זה' && !was) return { text: `${thing.many ? 'אלה' : thing.male ? 'זה' : 'זאת'} ${no}${thing.text}${tail.text}`, cut: tail.cut };
		const link = was ? was : /^(?:הם|הוא|היא)$/.test(who.text) ? '' : `${who.many ? (who.male ? 'הם' : 'הן') : who.male ? 'הוא' : 'היא'} `;
		return { text: `${who.text} ${was ? no + link : link + no}${thing.text}${tail.text}`, cut: tail.cut };
	}
	if (has(list, at, /^(?:says?|said|states?|asks?)$/) && list[at + 1]?.word === '"') return { text: `${who.text} ${formOf(['אומר', 'אומרת', 'אומרים', 'אומרות'], who.male, who.many)}: ${list[at + 1]!.raw}`, cut: at + 2 < list.length };
	// "They want to run the script".
	if (has(list, at, /^(?:wants?|wanted)$/) && has(list, at + 1, /^to$/) && list.length > at + 2) {
		const next = deed(list.slice(at + 2), 'to', true);
		return next && { text: `${who.text} ${no}${formOf(['רוצה', 'רוצה', 'רוצים', 'רוצות'], who.male, who.many)} ${next.text}`, cut: next.cut };
	}
	const verb = longest(does, list, at, 'verb');
	if (!verb) return undefined;
	const form = list[at]!.word;
	if (/ing$/.test(form) && !now) return undefined;
	past ||= /ed$/.test(form) || !!PAST[form];
	at += verb.size;
	// "This flag is used to hide errors", "is used for sorting", "is used as a key".
	if (verb.key === 'isfor') {
		const left = list.slice(at + 1);
		const now_ = `${who.text} ${no}${formOf(verb.value.now, who.male, who.many)}`;
		const act = has(list, at, /^to$/) || (/ing$/.test(left[0]?.word ?? '') && opensDeed(left)) ? deed(left, 'name', true) : undefined;
		if (act) return { text: `${now_} ${join('ל', act)}`, cut: act.cut };
		const end = ends(left, 0);
		const thing = end ? phrase(left.slice(0, end), false) : undefined;
		const tail = thing && rest(left.slice(end), thing.known, thing.key);
		return thing && tail ? { text: `${now_} ${join(has(list, at, /^as$/) ? 'כ' : has(list, at, /^in$/) ? 'ב' : 'ל', thing)}${tail.text}`, cut: tail.cut } : undefined;
	}
	const me = has(list, at, /^(?:me|us)$/) && /^(?:give|send|show|provide)$/.test(verb.key) ? ' לי' : '';
	if (me) at++;
	const nothing = has(list, at, /^no$/);
	if (nothing) at++;
	const base = `${who.text} ${nothing ? 'לא ' : no}${formOf(past ? verb.value.past : verb.value.now, who.male, who.many)}${me}`;
	if (at >= list.length) return verb.value.link ? undefined : { text: base, cut: false };
	if (has(list, at, /^that$/)) {
		const said = about(clause(list.slice(at + 1)));
		return said && /^(?:show|confirm|mention|explain|demonstrate|mean|specify|know|agree)$/.test(verb.key) ? { text: `${base} ${said.text}`, cut: said.cut } : undefined;
	}
	const { link } = verb.value;
	const end = longest(links, list, at, 'same') ? at : ends(list, at);
	const it = end === at + 1 && has(list, at, IT);
	const thing = it ? { text: 'זה', known: true, he: false } : end > at ? phrase(list.slice(at, end), false) : undefined;
	if (end > at && !thing) return undefined;
	const tail = rest(list.slice(end));
	if (!tail || (!thing && (link || !(tail.text || tail.cut)))) return undefined;
	// "This takes three days", "this suggests a pattern".
	const lasts = verb.key === 'take' && !!thing && 'key' in thing && /^(?:second|minute|hour|day|week|month|year|time|moment|while)$/.test(thing.key as string);
	const hints = /^(?:suggest|imply|indicate)$/.test(verb.key) && !!thing && !it;
	if (lasts || hints) return { text: `${who.text} ${nothing ? 'לא ' : no}${formOf(lasts ? ['לוקח', 'לוקחת', 'לוקחים', 'לוקחות'] : ['מצביע', 'מצביעה', 'מצביעים', 'מצביעות'], who.male, who.many)} ${lasts ? thing!.text : join('על', thing!)}${tail.text}`, cut: tail.cut };
	const object = !thing ? '' : !link ? undefined : link === 'את' ? ` ${thing.known ? 'את ' : ''}${thing.text}` : ` ${join(link, thing)}`;
	return object === undefined ? undefined : { text: `${base}${object}${tail.text}`, cut: tail.cut };
}

// After "the user": what is wanted, asked or said.
function userSays(list: Token[]): Piece | undefined {
	const words = list.map((token) => (token.name ? '\u0001' : token.word)).join(' ');
	const after = (sign: RegExp) => {
		const found = sign.exec(words);
		return found ? list.slice(found[0].trim().split(' ').length) : undefined;
	};
	const say = (head: string, piece: Piece | undefined) => piece && { text: `${head} ${piece.text}`.trim(), cut: piece.cut };
	const what = (part: Token[]): Piece | undefined => {
		const end = ends(part, 0);
		const thing = end ? phrase(part.slice(0, end), false) : undefined;
		const tail = thing && rest(part.slice(end), true, thing.key);
		return thing && tail ? { text: thing.text + tail.text, cut: tail.cut } : undefined;
	};
	if (/^(?:is )?(?:greet(?:s|ed|ing)(?: me| us)?|say(?:s|ing) (?:hi|hello|hey|shalom)|said (?:hi|hello|hey|shalom))\b/.test(words)) return { text: 'אומר שלום', cut: words.split(' ').length > 4 };
	if (/^(?:is )?(?:thank(?:s|ed|ing)|say(?:s|ing) (?:thanks|thank you)|said (?:thanks|thank you))\b/.test(words)) return { text: 'אומר תודה', cut: words.split(' ').length > 4 };
	let part: Token[] | undefined;
	const quote = /^(?:is |was |has |just )?(asks|asked|asking|says|said|saying|writes|wrote|writing)(?: me| us)?(?: in \w+)?(?: a question)? \u0001/.exec(words);
	if (quote && list.find((token) => token.name)!.word === '"') return { text: `${/^ask/.test(quote[1]!) ? 'שואל' : 'כותב'}: ${list.find((token) => token.name)!.raw}`, cut: !list.at(-1)!.name };
	part = after(/^(?:is |was )?(?:asks|asked|asking)(?: me| us)?(?= (?:a|another|two|three|some) (?:\w+ ){0,4}questions?\b)/);
	if (part) return say('שואל', what(part));
	if (/^(?:is )?(?:asks|asking)(?: a question)?$/.test(words)) return { text: 'שואל שאלה', cut: false };
	part = after(/^(?:is |was )?(?:wants?|wanted|wanting|would like|asks|asked|asking|requests|requested|requesting|instructs|instructed|expects|needs?|needed)(?: for)? (?:me|us|the model|the ai|the assistant) to(?= )/) ?? after(/^(?:is |was )?(?:asks|asked|asking|requests|requested|requesting) to(?= )/);
	if (part) return say('מבקש', deed(part, 'to'));
	part = after(/^(?:wants?|wanted|would like|wishes|hopes|is looking|is hoping) to (?:know|learn|find out|understand)(?= )/);
	if (part) {
		const ask = question(part);
		if (ask) return say('רוצה לדעת', ask);
		const from = has(part, 0, /^(?:about|more)$/) ? (has(part, 1, /^about$/) ? 2 : 1) : 0;
		const thing = what(part.slice(from));
		const verb = from ? 'לדעת על' : /learn$/.test(/^.*? to (?:know|learn|find out|understand)/.exec(words)![0]) ? 'ללמוד' : /find out$/.test(/^.*? to (?:know|learn|find out|understand)/.exec(words)![0]) ? 'לברר' : 'להבין';
		return thing && { text: `רוצה ${verb}${verb === 'להבין' && (has(part, 0, POINT) || part[0]!.name) ? ' את' : ''} ${thing.text}`, cut: thing.cut };
	}
	part = after(/^(?:wants?|wanted|would like|wishes|hopes|is looking|is hoping) to(?= )/);
	if (part) return say('רוצה', deed(part, 'to'));
	part = after(/^(?:is trying|tries|tried|is attempting) to(?= )/);
	if (part) return say('מנסה', deed(part, 'to'));
	part = after(/^(?:needs|has) to(?= )/);
	if (part) return say('צריך', deed(part, 'to'));
	part = after(/^(?:is |was )?(?:asks|asked|asking|inquir(?:es|ed|ing)|wonder(?:s|ing))(?: me| us)?(?: a question| questions)? (?:about|regarding|concerning)(?= )/);
	if (part) { const thing = question(part) ?? (/ing$/.test(part[0]!.word) ? deed(part, 'name') : undefined) ?? what(part); return thing && { text: `שואל ${join('על', thing)}`, cut: thing.cut }; }
	part = after(/^(?:is |was )?(?:asks|asked|asking|inquir(?:es|ed|ing)|wonder(?:s|ing))(?: me| us)?(?= (?:what|how|why|which|who|if|whether|where|when)\b)/);
	if (part) return say('שואל', question(part));
	part = after(/^(?:is |was )?(?:asks|asked|asking|looking|requesting) for(?= )/) ?? after(/^(?:wants?|wanted|would like|requests|requested|is requesting)(?= )/);
	const be = part && !/^(?:is |was )?(?:look|ask)/.test(words) ? part.findIndex((token, at) => at > 0 && token.word === 'to' && has(part!, at + 1, /^be$/)) : -1;
	if (part && be > 0) {
		const thing = has(part, 0, IT) && be === 1 ? { text: 'זה', male: true, many: false } : phrase(part.slice(0, be));
		const quality = thing && state(part, be + 2, thing.male, thing.many);
		const tail = quality && rest(part.slice(be + 2 + quality.size));
		return tail && { text: `רוצה ש${thing!.text} ${formOf(['יהיה', 'תהיה', 'יהיו', 'יהיו'], thing!.male, thing!.many)} ${quality!.text}${tail.text}`, cut: tail.cut };
	}
	if (part && has(part, 0, /^(?:it|this|that)$/) && !/^(?:is |was )?(?:look|ask)/.test(words)) {
		const tail = rest(part.slice(1));
		return tail && { text: `רוצה את זה${tail.text}`, cut: tail.cut };
	}
	if (part) {
		const looking = /^is looking/.test(words);
		// "My opinion" is the opinion of the one who answers.
		if (part.length === 2 && has(part, 0, /^my$/) && has(part, 1, /^(?:opinion|help|advice|name)$/)) return { text: `מבקש ${{ opinion: 'את דעתי', help: 'עזרה', advice: 'עצה', name: 'את שמי' }[part[1]!.word]}`, cut: false };
		return say(looking ? 'מחפש' : 'מבקש', what(part));
	}
	part = after(/^(?:is |was )?(?:probably )?(?:means?|meant|referring to|refers to)(?= )/);
	if (part) return say('מתכוון', part.length === 1 && has(part, 0, IT) ? { text: 'לזה', cut: false } : ((thing) => thing && { text: join('ל', { text: thing.text, he: /^ה/.test(thing.text) && has(part!, 0, /^the$/) }), cut: thing.cut })(what(part)));
	part = after(/^(?:needs?)(?= )/);
	if (part) return say('צריך', what(part));
	if (/^(?:is |has )?(?:writ(?:es|ing|ten)|wrote|speak(?:s|ing)|asks|asked|asking|communicating|typing)(?: me| us| to me| to us)? in (?:\w+)$/.test(words) && tongue(list.at(-1))) return { text: `כותב ב${tongue(list.at(-1))}`, cut: false };
	return undefined;
}

const ABOUT_ME: [RegExp, string][] = [
	[/^what (?:i|we) (?:already )?know(?: so far)?$/, 'מה ידוע'],
	[/^what (?:i|we) (?:have|have so far)$/, 'מה יש'],
	[/^what (?:i|we) (?:need|need to do)$/, 'מה צריך'],
	[/^what (?:i|we) (?:found|have found|learned)$/, 'מה נמצא'],
	[/^what (?:is|was) (?:being )?(?:asked|requested)(?: for)?$/, 'מה מבקשים'],
	[/^what (?:is|was) (?:needed|required)$/, 'מה נדרש'],
	[/^who (?:i am|am i|are you|you are)$/, 'מי אני'],
	[/^what (?:i am|am i|are you|you are)$/, 'מה אני'],
	[/^(?:what|how) (?:i can|can i|can you|you can|i could) (?:do|help)(?: with| for (?:them|you))?$/, 'במה אפשר לעזור'],
	[/^how (?:i am|am i|are you|i'm)(?: doing| feeling)?$/, 'מה שלומי'],
	[/^what (?:my name is|is my name|is your name|your name is)$/, 'מה השם שלי'],
	[/^what (?:model|language model|ai|ai model) (?:i am|am i|are you|you are)$/, 'איזה מודל אני']
];
// "How to fix the error", "what the user wants", "whether the file exists", "which tool to use".
function question(list: Token[]): Piece | undefined {
	if (list.length < 2 || list[0]!.name) return undefined;
	const mine = ABOUT_ME.find(([sign]) => sign.test(list.map((token) => token.word).join(' ')));
	if (mine) return { text: mine[1], cut: false };
	const [head, second] = [list[0]!.word, list[1]!.word];
	const say = (word: string, piece: Piece | undefined) => piece && { text: `${word} ${piece.text}`, cut: piece.cut };
	const ASK: Record<string, string> = { how: 'איך', what: 'מה', whether: 'אם', if: 'אם', when: 'מתי', where: 'איפה', why: 'למה', who: 'מי' };
	if (/^(?:how|what|whether|when|where)$/.test(head) && second === 'to') {
		const next = deed(list.slice(2), 'to');
		return head === 'what' && list.length > 3 ? undefined : say(ASK[head]!, next);
	}
	if (/^(?:if|whether)$/.test(head)) {
		const can = /^(?:i|we)$/.test(second) && has(list, 2, /^(?:can|could|should|need|have)$/);
		if (can) {
			const from = has(list, 3, /^to$/) ? 4 : 3;
			return say(has(list, 2, /^(?:can|could)$/) ? 'אם אפשר' : 'אם צריך', deed(list.slice(from), 'to'));
		}
		return say('אם', clause(list.slice(1)));
	}
	if (/^(?:how|why|when|where)$/.test(head)) {
		if (/^(?:many|much|long|often|far|old|big|well)$/.test(second)) return undefined;
		if (/^(?:i|we)$/.test(second) && has(list, 2, /^(?:can|could|should)$/)) return say(ASK[head]!, deed(list.slice(3), 'to'));
		return say(ASK[head]!, clause(list.slice(1)));
	}
	if (head === 'which' || (head === 'what' && longest(things, list, 1, 'thing'))) {
		const end = ends(list, 1);
		const thing = phrase(list.slice(1, end), false);
		if (!thing || end >= list.length) return undefined;
		const word = thing.many ? 'אילו' : thing.male ? 'איזה' : 'איזו';
		if (has(list, end, /^to$/)) return say(`${word} ${thing.text}`, deed(list.slice(end + 1), 'to'));
		if (has(list, end, /^(?:is|are)$/)) {
			const quality = longest(qualities, list, end + 1, 'same');
			const tail = quality && rest(list.slice(end + 1 + quality.size));
			return quality && tail ? { text: `${word} ${thing.text} ${agree(quality.value, thing.male, thing.many)}${quality.value.more ? ` ${quality.value.more}` : ''}${tail.text}`, cut: tail.cut } : undefined;
		}
		return undefined;
	}
	if (head === 'who' && list.length > 2) return clause(list);
	if (head === 'what') {
		// "What the user wants", "what is the goal", "what a loop is".
		const user = /^the$/.test(second) && has(list, 2, /^user$/) && !list[2]!.owner ? 3 : 0;
		if (user && has(list, user, /^(?:wants?|needs?|asked|asks|means?|meant|is)$/)) {
			const verb = list[user]!.word;
			const more = list.slice(user + 1).map((token) => token.word).join(' ');
			if (!/^(?:|for|asking|asking for|looking for|actually|exactly|really)$/.test(more)) return undefined;
			return { text: `מה המשתמש ${verb === 'is' ? (/looking/.test(more) ? 'מחפש' : 'מבקש') : /^want/.test(verb) ? 'רוצה' : /^need/.test(verb) ? 'צריך' : /^ask/.test(verb) ? 'ביקש' : 'התכוון'}`.replace('התכוון', 'מתכוון'), cut: false };
		}
		const is = has(list, 1, /^(?:is|are)$/);
		const part = is ? list.slice(2) : has(list, list.length - 1, /^(?:is|are|means)$/) ? list.slice(1, -1) : undefined;
		if (!part?.length) return undefined;
		const end = ends(part, 0);
		const thing = phrase(part.slice(0, end), false);
		const tail = thing && rest(part.slice(end), true, thing.key);
		if (!thing || !tail || tail.cut) return undefined;
		return { text: `${thing.known ? (thing.many ? (thing.male ? 'מהם' : 'מהן') : thing.male ? 'מהו' : 'מהי') : 'מה זה'} ${thing.text}${tail.text}`, cut: false };
	}
	return undefined;
}

// A line that is a question itself.
function asks(list: Token[]): Piece | undefined {
	const [head = '', second = '', third = ''] = list.map((token) => (token.name ? '' : token.word));
	const mine = /^(?:i|we)$/;
	const turned = (from: number) => [...list.slice(from)];
	const say = (word: string, piece: Piece | undefined) => piece && { text: `${word} ${piece.text}?`, cut: piece.cut };
	if (/^(?:should|shall|can|could|do|must)$/.test(head) && mine.test(second)) {
		if (head === 'do') {
			if (/^(?:need|have)$/.test(third) && has(list, 3, /^to$/)) return say('האם צריך', deed(turned(4), 'to'));
			const thing = /^(?:need|have)$/.test(third) ? phrase(list.slice(3), false) : undefined;
			return thing && { text: `האם ${third === 'need' ? 'צריך' : 'יש'} ${thing.text}?`, cut: false };
		}
		return say(/^c/.test(head) ? 'האם אפשר' : 'האם', deed(turned(2), 'to'));
	}
	const all = list.map((token) => (token.name ? '\u0001' : token.word)).join(' ');
	if (/^how (?:can|may) (?:i|we) (?:help|assist)(?: you)?(?: today| with| further)?$/.test(all)) return { text: 'במה אפשר לעזור?', cut: false };
	if (/^what (?:do|should|can|must) (?:i|we) (?:need to |have to )?(?:do|say)(?: next| now)?$/.test(all)) return { text: `מה ${/need|have/.test(all) ? 'צריך ' : ''}${/ say/.test(all) ? 'לומר' : 'לעשות'}?`, cut: false };
	if (/^what else (?:should|can|do) (?:i|we)/.test(all)) return say('מה עוד', deed(list.slice(/^what else do/.test(all) ? 6 : 4), 'to', true));
	if (/^what about /.test(all)) { const thing = phrase(list.slice(2)); return thing && { text: `מה עם ${thing.text}?`, cut: false }; }
	// "Could it be a mistake?" is "it could be a mistake", asked.
	if (/^(?:will|would|could|can|should|might|may)$/.test(head) && !mine.test(second)) {
		for (let size = 2; size < list.length; size++) {
			const said = clause([...list.slice(1, size), list[0]!, ...list.slice(size)]);
			if (said && !said.cut) return { text: `האם ${said.text}?`, cut: false };
		}
		return undefined;
	}
	// "What if the list is empty?", "how many items are there?", "where is the file?", "which tool should I use?".
	if (head === 'what' && /^(?:if|happens)$/.test(second)) {
		const said = second === 'if' ? clause(turned(2)) : /^(?:if|when)$/.test(third) ? clause(turned(3)) : undefined;
		return said && { text: `${second === 'if' ? 'מה אם' : third === 'if' ? 'מה קורה אם' : 'מה קורה כאשר'} ${said.text}?`, cut: said.cut };
	}
	if (head === 'how' && /^(?:many|much)$/.test(second)) {
		const end = ends(list, 2);
		const thing = phrase(list.slice(2, end), false);
		const tail = list.slice(end).map((token) => token.word).join(' ');
		const word = /^(?:are|is|were|was) there$/.test(tail) ? 'יש' : /^(?:do|should) (?:i|we) (?:need|have)$/.test(tail) ? (/need/.test(tail) ? 'צריך' : 'יש') : /^(?:are|is) (?:needed|required)$/.test(tail) ? 'צריך' : undefined;
		return thing && word ? { text: `כמה ${thing.text} ${word}?`, cut: false } : undefined;
	}
	if (/^(?:where|who)$/.test(head) && /^(?:is|are)$/.test(second)) {
		const thing = phrase(turned(2));
		return thing && { text: `${head === 'who' ? 'מי' : 'איפה'} ${thing.text}?`, cut: false };
	}
	if (/^(?:which|what)$/.test(head) && list.some((token) => /^(?:i|we)$/.test(token.word) && !token.name)) {
		const at = list.findIndex((token) => /^(?:should|can|could|do|must)$/.test(token.word) && !token.name);
		const thing = at > 1 && at === ends(list, 1) ? phrase(list.slice(1, at), false) : undefined;
		const verb = thing && list.length === at + 3 ? longest(actions, list, at + 2, 'verb')?.value : undefined;
		if (thing && verb) return { text: `${verb.toLink.length === 1 ? verb.toLink : verb.toLink ? `${verb.toLink} ` : ''}${thing.many ? 'אילו' : thing.male ? 'איזה' : 'איזו'} ${thing.text} ${verb.to}?`, cut: false };
	}
	if (head === 'what' && /^(?:is|does|did)$/.test(second) && third === 'the' && has(list, 3, /^user$/)) {
		const verb = list.slice(4).map((token) => token.word).join(' ');
		const said = { asking: 'שואל', 'asking for': 'מבקש', 'looking for': 'מחפש', want: 'רוצה', need: 'צריך', mean: 'מתכוון', ask: 'שאל', 'ask for': 'ביקש', 'trying to do': 'מנסה לעשות' }[verb];
		if (said) return { text: `מה המשתמש ${said}?`, cut: false };
	}
	if (/^(?:how|what|when|where)$/.test(head) && /^(?:should|can|could|do|to|shall)$/.test(second)) {
		const word = { how: 'איך', what: 'מה', when: 'מתי', where: 'איפה' }[head]!;
		if (second === 'to') return say(word, deed(turned(2), 'to'));
		if (mine.test(third)) return head === 'what' && list.length > 4 ? undefined : say(word, deed(turned(3), 'to'));
	}
	if (head === 'what' && /^(?:does|did)$/.test(second) && /^the$/.test(third) && has(list, 3, /^user$/)) {
		const verb = list[4]?.word;
		const said = verb && { want: 'רוצה', need: 'צריך', mean: 'מתכוון', ask: 'ביקש' }[verb];
		return said && list.length === 5 ? { text: `מה המשתמש ${said}?`, cut: false } : undefined;
	}
	if (/^(?:how|why|when|where)$/.test(head) && /^(?:does|do|did)$/.test(second)) {
		const said = clause(turned(2));
		return said && { text: `${{ how: 'איך', why: 'למה', when: 'מתי', where: 'איפה' }[head]} ${said.text}?`, cut: said.cut };
	}
	if (/^(?:is|are|was|were)$/.test(head) || (/^(?:why|how|when|where)$/.test(head) && /^(?:is|are|was|were)$/.test(second))) {
		// "Is the file missing" is "the file is missing", asked.
		const from = /^(?:is|are|was|were)$/.test(head) ? 0 : 1;
		const word = from ? { why: 'למה', how: 'איך', when: 'מתי', where: 'איפה' }[head]! : 'האם';
		for (let size = list.length - 1; size > from + 1; size--) {
			const said = clause([...list.slice(from + 1, size), list[from]!, ...list.slice(size)]);
			if (said && !said.cut) return { text: `${word} ${said.text}?`, cut: false };
		}
		return undefined;
	}
	if (/^(?:does|do|did)$/.test(head)) {
		const said = clause(turned(1));
		return said && { text: `האם ${said.text}?`, cut: said.cut };
	}
	const said = /^(?:what|which)$/.test(head) ? question(list) : undefined;
	return said && { ...said, text: `${said.text}?` };
}

// "Based on the search results": what comes next is based on it.
function based(list: Token[]): Piece | undefined {
	const size = has(list, 0, /^given$/) ? 1 : has(list, 0, /^(?:based|according)$/) && has(list, 1, /^(?:on|to)$/) ? 2 : 0;
	const thing = size ? phrase(list.slice(size, ends(list, size))) : undefined;
	const tail = thing && rest(list.slice(ends(list, size)));
	return thing && tail && !tail.cut ? { text: `לפי ${thing.text}${tail.text}`, cut: false } : undefined;
}

// ---------- the line ----------
const OPENERS = /^(?:okay|ok|or(?= (?:using|simply|just|better|more|with|even|use|we|i)\b)|so|now|well|hmm+|alright|all right|right(?=,)|wait|actually|(?:first|second|third)(?=,|:| i | we | let)|first of all|firstly|secondly|thirdly|next(?=,| i | we | let)|then|finally|lastly|also|thus|therefore|hence|but|and|however|additionally|furthermore|moreover|again(?=,)|yes|no(?=,)|anyway|overall(?=,)|in summary|in short|let's see(?=[,.:])|for now|to do this|to answer this|here|ultimately|basically|essentially|clearly|obviously|in this case|at this point|as a result|for this|importantly|note that|remember that|the (?:first|next|last|final) (?:step|thing) is(?= to))\b[\s,.:!-]*(?=\S)/i;
// How sure the writer is. It stays with a sentence ("it seems that the file is missing").
const HEDGE = /^(?:((?:i|we) (?:think|believe|guess|suppose)(?: that)?|it (?:seems|appears)(?: that| like)?(?= (?:the|there|that|a|an|they|we|i|user|this|my|some|no)\b)|it looks (?:like|as if|as though)|apparently|probably|likely)|maybe|perhaps|possibly)\b[\s,]+(?=\S)/i;
const WILL = /^(?:(?:i|we)(?: just| also| still| only| really| now| then| first)?(?:'ll| will| shall| should| must| need to| needs to| have to| has to| want to| would like to|'d like to| am going to|'m going to| are going to|'re going to| would| do need to|'ve got to| ought to)|let me|let's|let us|lets|time to|need to|needs to|have to|going to|(?:should|must)(?! (?:i|we|it|the|this)\b)|(?:the|my|our) (?:goal|task|job|plan|aim|next step|first step|idea|instructions?) (?:is|are|here is) to|(?:it(?:'s| is| would be| might be) )?(?:best|better|good|useful|helpful|important|necessary|worth|easier) to|to(?= [a-z]+ (?:the|a|an|this|my|all|it)\b[^,]*$)|(?:i|we)(?:'m| am|'re| are)(?: now| currently| also| still)?(?= \w+ing\b)|(?:i|we)(?:'ve| have)(?: already| just)?(?= \w+(?:ed|nd|de|lt|en)\b))\s+(?=\S)/i;
const NOT = /^(?:(?:i|we) (?:should|must|will|shall)(?: not|n't)|(?:i|we) (?:won't|shouldn't|mustn't)|(?:should|must) not|do not|don't|never|let's not|(?:i|we) (?:should|must|will|'ll )?never|make sure (?:not to|i don't|we don't)|be careful not to|not)\s+(?=\S)/i;
const CANNOT = /^(?:i|we) (?:can't|cannot|can not|couldn't|could not|am not able to|are not able to|am unable to|are unable to)\s+(?=\S)/i;
const CAN = /^(?:(?:i|we) (?:can|could|may|might|am able to|are able to)(?: also| just| simply| now)?|(?:it's|it is) possible to)\s+(?=\S)/i;
const NO_NEED = /^(?:(?:(?:i|we) )?(?:don't|do not) (?:need|have) to|(?:there(?:'s| is) )?no need to)\s+(?=\S)/i;
// What only opens a sentence: "Since the user wrote in Hebrew, I should ...". A condition ("if") is not one of them.
const BEFORE = /^(?:since|because|as|given|based on|according to|now that|after|before|with|for|while|although|though|considering|from|in|on|at|to|by|when|looking at|using)\b[^,]{3,120}, (?=(?:so |then |now )?(?:i|we|let|the|my|it|there|this)\b)/i;
const CODE = /<\/?[a-z][\w-]*(?:[\s>]|$)|<!--|\w="|[{};]\s*$|=>|^(?:import|def|const|let|var|return|public|void|#include)\b.*[({;:=]|^[\w.]+\([^)]*\)$/i;
const MATH = /[\w)]\s*=\s*[-\d$(\w]|[\u2248\u2264\u2265\u2260\u00d7\u00f7\u221a\u2211\u2192]|\$|\\[a-z]+|\d\s*[*+/x^]\s*\d|\d\s+-\s+\d|^\W*\d[\d\s.,%]*$/;
const NOTHING = /^(?:(?:so |now |then |okay )?(?:i|we) (?:need|have|want|should|must|can|will|could)(?: to)?$|\W*(?:here(?:'s| is) (?:a|the|my) )?(?:detailed |suggested |step-by-step |internal )*(?:thinking|thought|reasoning) process\b.*|\W*(?:thinking|thought|thoughts|reasoning|start thinking|end of thought.*)\W*$)/i;
const LABEL = /^(?:goal|task|plan|topic|question|request|action|idea|option|conclusion|result|constraint|note|next step|step|answer|response|output|input|language|tone|style|format|problem|solution|summary|example|tool|context|intent|user intent|user request|user question|user's request|user's question|user's goal|user goal|objective|strategy|requirement|requirements|constraints|role|audience|decision)$/i;
const TITLED = (text: string) => {
	const words = (text.match(/[A-Za-z][\w'-]*/g) ?? []).slice(1).filter((word) => word.length > 3 && !/^(?:with|from|into|that|this|these|those|against|using|between|about|before|after|based|your|their|what|when|where|which|than|then|over|under|within|during|through)$/.test(word));
	return words.length > 0 && words.filter((word) => /^[A-Z]/.test(word)).length > words.length * 0.6;
};
const SELF = /^(?:self-correction|self-review|refinement|draft|internal monologue|mental|optional|self-check|revised)\b/i;

const NONE: Inner = { text: '', how: 'none' };
const said = (piece: Piece | undefined, cut = false): Inner => (piece ? { text: piece.text, how: piece.cut || cut ? 'part' : 'whole', more: piece.cut } : NONE);

// The short forms in full ("can't"), and a verb beside its other half ("break this down").
const calmed = (calm: string) => calm.replace(/\b(that|it|there|what|who|how|where|here)'s\b/gi, '$1 is').replace(/\b(they|you)'re\b/gi, '$1 are').replace(/\b(they|you)'ve\b/gi, '$1 have').replace(/\b(?:is|are) having\b/gi, 'have').replace(/\b(?:is|are) used (for|as|in)\b/gi, 'isfor $1').replace(/\b(?:is|are) used to\b/gi, 'isfor to').replace(/\b(?:about|around|roughly|nearly|almost) (?=\d)/gi, 'approximately ').replace(/\bcan't\b/gi, 'can not').replace(/\bwon't\b/gi, 'will not').replace(/\b(\w+)n't\b/gi, '$1 not').replace(/\bmore (?=\w+ly\b)/gi, '').replace(/\b(break|figure|look|sum|write|lay|work|clean|map|set|wrap|fill|put|narrow|point|sort|try|think|walk) (this|it|that|them|everything|the [\w-]+(?: [\w-]+)?) (down|out|up|together|through)\b/gi, '$1 $3 $2').replace(/\bstep[- ]by[- ]step(?=$|[,.;]| (?:with|and|to|in)\b)/gi, 'stepwise').replace(/([\p{L}\w+]*\p{L})\s*[/&]\s*(?=(\p{L}[\w+]*))/gu, (all, one: string, other: string) => (/^[A-Z][A-Z\d+]+$/.test(one) && /^[A-Z][A-Z\d+]+$/.test(other) ? all : `${one} and `)).replace(/\bin order(?=$|[,.;])/g, 'orderly').replace(/\b(ask(?:s|ed|ing)?) about (?=(?:who|what|which|where|when|how|why|whether|if)\b)/gi, '$1 ').replace(/\bstates(?=\s*(?:[:,"]|that\b|$))/g, 'says').replace(/\bwho ((?:[A-Z][\w.]+ ){1,3})is$/g, 'who is $1').replace(/\bSun(?=,? \d|, [A-Z])/g, 'Sunday');

// What the user asked, in the user's own words.
const ASKED = /^(?:the )?user(?:'s)? (?:(?:is|has|had|was|just|also) )*(ask(?:s|ed|ing)?|says?|said|saying|writ(?:es|ing|ten)|wrote|question|query|message|request|prompt|input)(?: me)?(?: is| was| says| reads)?(?: in (\w+))?\s*[:,]?\s*("[^"]+"?)(.*)$/i;
export function hebrewStep(line: string): Said {
	const codes: string[] = [];
	const { more, ...said } = inHebrew(line.replace(/`([^`]{1,60})`/g, (_, code: string) => `\u0004${codes.push(code) - 1}\u0004`));
	// The signs of a name stay in their places in the Hebrew line.
	said.text = said.text.replace(/\u0004(\d+)\u0004/g, (_, at: string) => (/^[\w.]+$/.test(codes[Number(at)]!) ? codes[Number(at)]! : `\u2066${codes[Number(at)]!}\u2069`));
	// What was left out, in Hebrew or in the line itself, is marked.
	return said.text && said.how !== 'none' && (more || /\u2026["']?$/.test(line)) && !/[\u2026?!]["']?$/.test(said.text) ? { ...said, text: `${said.text}\u2026` } : said;
}
// Where a line may stop when what comes next is not known: "Compare the results of ...". The opening is said, and "..." after it.
const STOPS = /^(?:in|on|at|for|with|from|by|via|using|about|into|as|when|if|where|while|than|and|or|that|to|because|since|so|but|which|who|of|before|after|between|through|without|within|during|based|such|including|regarding|across|like|against|-)$/i;
const NEEDS = /^(?:number|list|lot|kind|type|set|part|one|some|all|none|sum|amount|out|because|instead|name|rest|most|each|any|both|either|wants?|needs?|have|has|going|trying|able|used|is|are|was|were|be|not|no|the|an?)$/i;
function inHebrew(line: string): Inner {
	const said = known(line);
	if (said.how !== 'none' || /[:?]|\s-\s/.test(line)) return said;
	const torn = /\u2026$/.test(line);
	const words = line.replace(/\u2026$/, '').split(' ');
	const least = line.length * (torn ? 0.55 : 0.45);
	for (let size = words.length - 1; size > 2; size--) {
		if (!(torn && size > words.length - 3) && !STOPS.test(words[size]!)) continue;
		const left = words.slice(0, size).join(' ').replace(/[,;]$/, '');
		if (left.length < least || left.length < 14) break;
		if (NEEDS.test(words[size - 1]!) || STOPS.test(words[size - 1]!) || (left.match(/["`]/g)?.length ?? 0) % 2) continue;
		const part = known(left);
		if ((part.how === 'whole' || part.how === 'part') && part.text.split(' ').length > 1) return { ...part, how: 'part', more: true };
	}
	return said;
}
function known(line: string): Inner {
	if (/[\u0590-\u05ff]/.test(line) && !/[a-z]{3,}.*[a-z]{3,}.*[a-z]{3,}/i.test(line)) return { text: line, how: 'whole' };
	let text = line.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, ' - ').replace(/\*\*|__/g, '').replace(/^[^\p{L}\p{N}$("'`<[\\\u0004]+/u, '').replace(/^\(?\d{1,3}[.)]\s+(?=\S)/, '').trim();
	const torn = /\u2026$/.test(text);
	text = text.replace(/\u2026$/, '').trim();
	if (NOTHING.test(text)) return { text: '', how: 'empty' };
	const asked = ASKED.exec(text);
	if (asked) {
		const [, verb = '', , quote = '', after = ''] = asked;
		const head = /^ask/i.test(verb) ? 'המשתמש שואל' : /^(?:sa|wr)/i.test(verb) ? 'המשתמש כותב' : /^(?:question|query)/i.test(verb) ? 'שאלת המשתמש' : /^request/i.test(verb) ? 'בקשת המשתמש' : 'הודעת המשתמש';
		if (/^(?:$|[.,;(\s-]|which|in )/i.test(after)) return { text: `${head}: ${quote.replace(/([^"])$/, '$1"')}`, how: 'whole' };
	}
	if (CODE.test(text) || MATH.test(text)) return NONE;
	// "Step 2: check the file".
	const numbered = /^(step|stage|phase|option|case|part|constraint|rule|example|question|scenario|attempt|idea|section|approach|method) (\d+|[a-d])\b[\s:.)-]*/i.exec(text);
	if (numbered) {
		const name = /^attempt$/i.test(numbered[1]!) ? 'ניסיון' : /^step$/i.test(numbered[1]!) ? 'שלב' : things.get(numbered[1]!.toLowerCase())!.one;
		const next = text.slice(numbered[0].length);
		if (!next) return { text: `${name} ${numbered[2]!.toUpperCase()}`, how: 'whole' };
		// "Option A includes a chart" is a sentence.
		const sentence = /^[:.)-]/.test(numbered[0].slice(numbered[1]!.length + 2)) || !/^(?:\w+s|is|has|does|can|should|would|will|and|vs) /.test(next) ? undefined : clause(tokens(calmed(text), false));
		if (sentence) return said(sentence);
		const more = inHebrew(next);
		return more.text && more.how !== 'none' ? { ...more, text: `${name} ${numbered[2]!.toUpperCase()}: ${more.text}` } : NONE;
	}
	// What is in brackets only adds to the line, unless it is all of it.
	text = text.replace(/\((in (?:hebrew|english))\b[^)]*\)?/i, '$1');
	const inside = /^\(([^)]*)\)?$/.exec(text)?.[1];
	const bare = (inside ?? text.replace(/\s*[([{][^)\]}]*(?:[)\]}]|$)/g, ' ')).replace(/\s+/g, ' ').trim();
	const less = inside === undefined && bare !== text;
	text = bare;
	if (!text || (less && SELF.test(text) && text.split(' ').length < 2 && !whole.has(text.toLowerCase()))) text = text || line;
	const colon = text.search(/:(?=\s|$)|\s-\s/);
	if (colon > 0) {
		const left = text.slice(0, colon).trim();
		const right = text.slice(colon + 1).replace(/^\s*-?\s*/, '').trim();
		if (!right) return inHebrew(left);
		const first = inHebrew(left);
		if (first.how === 'none') return NONE;
		const second = inHebrew(right);
		if (first.how === 'empty') return second;
		const label = LABEL.test(left.replace(/^(?:the|my|user's) /i, ''));
		const paint = colour(right);
		if (paint) return { text: `${first.text}: ${paint}`, how: 'whole' };
		// "Style: warm and simple".
		const about_ = second.how === 'none' ? things.get(left.toLowerCase()) : undefined;
		const list = about_ ? tokens(calmed(right), false) : [];
		const how = about_ && state(list, 0, about_.male, false);
		if (how && how.size === list.length) return { text: `${first.text}: ${how.text}`, how: 'whole' };
		if (second.text && second.how !== 'none' && (label || first.text.length + second.text.length < 46)) return { ...second, text: `${first.text.replace(/\?$/, '')}: ${second.text}` };
		return label || !left.includes(' ') ? NONE : { ...first, how: 'part' };
	}

	// Only the first sentence.
	const more = /^(.{12,}?[.!?]["')]*)\s+(?=[A-Z"])/.exec(text)?.[1];
	if (more && !/\b(?:vs|e\.g|i\.e|etc|dr|mr|mrs|st|no)\.$/i.test(more)) return { ...inHebrew(more), ...(inHebrew(more).how === 'whole' ? { how: 'part' as const } : {}) };
	// "If the file is missing, create it".
	const when = /^if ([^,]{4,80}), (?:then )?(.{4,})$/i.exec(text);
	if (when) {
		const cause = clause(tokens(calmed(when[1]!), false));
		const then = cause && !cause.cut ? inHebrew(when[2]!) : NONE;
		return then.how === 'whole' || then.how === 'part' ? { ...then, text: `אם ${cause!.text}: ${then.text}` } : NONE;
	}
	const titled = (title = TITLED(text));
	let calm = text;
	const lead_ = /^(?:alternatively|another (?:option|way|approach|possibility) (?:is|would be)|or (?:maybe|perhaps|we could|i could))\b[\s,:]*(?=\S)/i.exec(calm) ? 'אפשרות נוספת: ' : /^(?:for example|for instance|e\.g\.)[\s,:]+(?=\S)/i.test(calm) ? 'לדוגמה: ' : '';
	if (lead_) {
		const inner = inHebrew(calm.replace(/^(?:alternatively|another (?:option|way|approach|possibility) (?:is|would be)|or (?:maybe|perhaps)|or(?= (?:we|i) could)|for example|for instance|e\.g\.)[\s,:]*/i, ''));
		return inner.how === 'whole' || inner.how === 'part' ? { ...inner, text: lead_ + inner.text } : NONE;
	}
	let how: '' | 'will' | 'not' | 'cannot' | 'can' | 'no need' = '';
	let cut = less;
	let hedge = '';
	for (let times = 0; times < 6; times++) {
		const before = calm;
		const unsure = how ? undefined : HEDGE.exec(calm);
		if (unsure) { hedge = unsure[1] ? 'נראה ש' : 'אולי '; calm = calm.slice(unsure[0].length); }
		if (whole.has(calm.toLowerCase().replace(/[.!?]+$/, ''))) break;
		calm = calm.replace(BEFORE, () => ((cut = true), '')).replace(OPENERS, '');
		for (const [sign, name] of [[NO_NEED, 'no need'], [CANNOT, 'cannot'], [NOT, 'not'], [CAN, 'can'], [WILL, 'will']] as const) {
			if (how && how !== 'will') break;
			const next = calm.replace(sign, '');
			if (next !== calm) { calm = next; how = name; break; }
		}
		if (how) calm = calm.replace(/^(?:also|now|first|probably|just|then|simply|definitely|still|be sure to|go ahead and|try and|at least|maybe|perhaps|quickly go|start by|begin by|only|need to|have to|want to|be able to)\s+(?=\S)/i, '');
		if (calm === before) break;
	}
	const question_ = /\?$/.test(calm);
	calm = calm.replace(/[.!?]+$/, '');
	const plain = calmed(calm);
	const list = tokens(plain, titled);
	if (!list.length) return NONE;
	const key = list.map((token) => (token.name ? token.raw.toLowerCase() : token.word)).join(' ');
	const known = whole.get(calm.toLowerCase()) ?? whole.get(key) ?? whole.get(key.replace(/^(?:the|a|an|my) /, ''));
	if (known && how !== 'not' && how !== 'cannot' && !(how === 'will' && list.length === 1 && longest(actions, list, 0, 'verb'))) return { text: known, how: cut ? 'part' : 'whole' };
	// The arguments of a function are its parameters.
	const coded = /\b(?:function|method|script|command|constructor)s?\b/i.test(text);
	const end = (found: Piece | undefined) => {
		const piece = found && coded ? { ...found, text: found.text.replace('ארגומנט', 'פרמטר') } : found;
		return said(piece && torn && !piece.cut && list.length > 3 ? { ...piece, cut: true } : piece, cut);
	};
	// "The structure of the answer" is "the answer's structure".
	for (let at = 1; at < list.length - 1; at++) {
		if (!has(list, at, /^of$/) || list[at - 1]!.name) continue;
		const from = has(list, at + 1, /^(?:the|my|our|this|that)$/) ? at + 2 : at + 1;
		let to = from;
		while (to < list.length && (list[to]!.name || !(STOP.test(list[to]!.word) || CONNECT.test(list[to]!.word) || links.has(list[to]!.word)))) to++;
		let size = 1;
		while (size < 4 && at - size > 0 && longest(things, list, at - size - 1, 'thing')?.size === size + 1) size++;
		const head = longest(things, list, at - size, 'thing');
		const owner = list.slice(from, to);
		if (at - size > 0 && has(list, at - size - 1, /^an?$/)) continue;
		if (!head || head.size !== size || list.slice(0, at).some((token) => /^(?:each|every|all|some|any|part|parts|list|number|lot|kind|type|set|summary)$/.test(token.word)) || /[ ^~]/.test(head.value.one) || !owner.length || owner.some((token) => token.name || POINT.test(token.word)) || !phrase(owner) || (from === at + 1 && !titled)) continue;
		const own = owner.map((token, index) => (index === owner.length - 1 ? { ...token, owner: true } : token));
		const before = list.slice(0, at - size);
		// The article of the owner is the one that counts.
		const point = before.length && /^(?:the|a|an)$/.test(before.at(-1)!.word) ? 1 : 0;
		if (!point && before.length && (qualities.has(before.at(-1)!.word) || things.has(before.at(-1)!.word))) continue;
		list.splice(0, to, ...before.slice(0, before.length - point), THE, ...own, ...list.slice(at - size, at));
	}

	if (how === 'not' || how === 'cannot' || how === 'can' || how === 'no need') {
		const next = deed(list, 'to');
		return next ? end({ ...next, text: `${{ not: 'לא', cannot: 'אי אפשר', can: 'אפשר', 'no need': 'אין צורך' }[how]} ${next.text}` }) : NONE;
	}
	const mine = has(list, 0, /^(?:i|we)$/);
	const lead = mine ? list.slice(1) : list;
	if (mine && has(lead, 0, /^(?:know|see|found|notice|noticed)$/) && has(lead, 1, /^that$/)) {
		const said = about(clause(lead.slice(2)));
		return said ? end({ text: `${lead[0]!.word === 'know' ? 'ידוע' : 'רואים'} ${said.text}`, cut: said.cut }) : NONE;
	}
	if (mine && has(lead, 0, /^(?:am|are)$/) && has(lead, 1, /^not$/) && has(lead, 2, /^(?:sure|certain)$/)) {
		const ask = question(lead.slice(3));
		const tail = ask ? { text: ` ${ask.text}`, cut: ask.cut } : lead.length > 3 ? rest(lead.slice(3)) : { text: '', cut: false };
		return tail ? end({ text: `אין ודאות${tail.text.replace(/^ על /, ' לגבי ')}`, cut: tail.cut }) : NONE;
	}
	// "Be polite and helpful", "stay neutral": the answer.
	if (!mine && !question_ && (!how || how === 'will') && has(list, 0, /^(?:be|stay|remain|sound|keep)$/) && list.length > 1) {
		const from = has(list, 1, /^it$/) ? 2 : 1;
		const how_ = has(list, from, /^(?:specific|particular|certain|sure|aware|able|first|ready|available|based|used|left|right|same|other|different)$/) ? undefined : state(list, from, false, false);
		if (how_ && from + how_.size === list.length) return end({ text: `תשובה ${how_.text}`, cut: false });
	}
	if (how === 'will') return end(deed(lead, 'name', true));
	// "No search needed", "no tool available".
	if (has(list, 0, /^no$/) && list.length > 1) {
		const last = list.at(-1)!.word;
		const need = /^(?:needed|required|necessary)$/.test(last);
		const body = list.slice(1, need || /^(?:available|found)$/.test(last) ? -1 : undefined).filter((token) => !/^(?:is|are)$/.test(token.word));
		const stop = ends(body, 0);
		const thing = phrase(body.slice(0, stop), false);
		const tail = thing && rest(body.slice(stop));
		return thing && tail ? end({ text: `${need ? `אין צורך ${join('ב', thing)}` : `אין ${thing.text}`}${tail.text}`, cut: tail.cut }) : NONE;
	}
	if (question_ || has(list, 0, /^(?:what|how|why|which|who|where|when|is|are|does|do|did|should|can|could|will|would)$/)) {
		const next = asks(list) ?? question(list);
		return next ? end({ ...next, text: next.text.endsWith('?') || !question_ ? next.text : `${next.text}?` }) : NONE;
	}
	if (mine && has(list, 1, /^(?:see|do)$/) && (has(list, 1, /^see$/) || (has(list, 2, /^not$/) && has(list, 3, /^(?:know|see)$/)))) {
		const from = has(list, 1, /^see$/) ? 2 : 4;
		const know = has(list, 3, /^know$/) && from === 4;
		const ask = question(list.slice(from));
		if (ask) return end({ text: `${know ? 'לא ידוע' : from === 4 ? 'לא רואים' : 'רואים'} ${ask.text}`, cut: ask.cut });
		const stop = ends(list, from);
		const thing = phrase(list.slice(from, stop), false);
		const tail = thing && rest(list.slice(stop));
		if (!thing || !tail) return NONE;
		return end({ text: know ? `${thing.text}${tail.text} לא ${formOf(['ידוע', 'ידועה', 'ידועים', 'ידועות'], thing.male, thing.many)}` : `${from === 4 ? 'לא ' : ''}רואים ${thing.known ? 'את ' : ''}${thing.text}${tail.text}`, cut: tail.cut });
	}
	// "We are given a list", "we are asked to find the sum".
	if (mine && has(list, 1, /^(?:are|were|am)$/) && has(list, 2, /^(?:given|asked)$/) && list.length > 4) {
		if (has(list, 2, /^asked$/)) return has(list, 3, /^to$/) ? end(((next) => next && { ...next, text: `מבקשים ${next.text}` })(deed(list.slice(4), 'to'))) : NONE;
		const stop = ends(list, 3);
		const thing = phrase(list.slice(3, stop), false);
		const tail = thing && rest(list.slice(stop));
		return thing && tail ? end({ text: `${formOf(['התקבל', 'התקבלה', 'התקבלו'], thing.male, thing.many)} ${thing.text}${tail.text}`, cut: tail.cut }) : NONE;
	}
	if (mine && has(list, 1, /^(?:have|need|don't|do)$/)) {
		const none = has(list, 1, /^don't$/) || (has(list, 1, /^do$/) && has(list, 2, /^not$/)) || has(list, 2, /^no$/);
		const from = has(list, 1, /^do$/) ? 4 : none ? 3 : 2;
		const verb = has(list, 1, /^don't$/) ? list[2]?.word : has(list, 1, /^do$/) ? list[3]?.word : list[1]!.word;
		const stop = ends(list, from);
		const thing = /^(?:have|need)$/.test(verb ?? '') ? phrase(list.slice(from, stop), false) : undefined;
		const tail = thing && rest(list.slice(stop));
		if (!thing || !tail) return NONE;
		const object = `${thing.known && verb === 'have' ? 'את ' : ''}${thing.text}${tail.text}`;
		return end({ text: verb === 'have' ? `${none ? 'אין' : 'יש'} ${has(list, 0, /^we$/) ? 'לנו' : 'לי'} ${object}` : none ? `אין צורך ${join('ב', thing)}${tail.text}` : `צריך ${object}`, cut: tail.cut });
	}
	if (mine) return end(deed(lead, 'name', true));
	// A whole sentence says more than its first words.
	const sentence = (!titled && !(opensDeed(list) && has(list, 1, POINT))) || list.some((token) => !token.name && /^(?:is|are|was|were|has|have|wants?|asks|needs)$/.test(token.word)) ? clause(list) : undefined;
	if (sentence) return end(hedge && !sentence.text.startsWith('ייתכן') ? { ...sentence, text: hedge === 'אולי ' ? hedge + sentence.text : `נראה ${about(sentence)!.text}` } : sentence);
	if (subject(list)?.user) return NONE;
	if (list.some((token, at) => at > 0 && !token.name && /^(?:is|are|was|were|has|had)$/.test(token.word)) && !opensDeed(list)) return NONE;
	if (has(list, 0, /^(?:if|when)$/)) { const when_ = question(list); return when_ ? end(when_) : NONE; }
	const next = deed(list, 'name') ?? based(list);
	if (next) return end(next);
	if (opensDeed(list) && !things.has(list[0]!.word)) return NONE;
	// No action: a thing alone, or a few of them.
	const stop = ends(list, 0);
	const thing = stop ? phrase(list.slice(0, stop)) : undefined;
	const tail = thing && !thing.name ? rest(list.slice(stop), thing.known, thing.key) : undefined;
	if (thing && tail && !(tail.cut && !tail.text && list.length - stop > 3 && !cut)) return end({ text: thing.text + tail.text, cut: tail.cut });
	// "Final selection and formatting": each side for itself.
	const middle = list.findIndex((token) => token.word === 'and' && !token.name);
	if (middle < 1 || list.slice(middle + 1).some((token) => CONNECT.test(token.word))) return NONE;
	const one = (part: Token[]) => { const stopped = ends(part, 0); return deed(part, 'name') ?? (stopped === part.length ? phrase(part) : undefined); };
	const [left, right] = [one(list.slice(0, middle)), one(list.slice(middle + 1))];
	return left && right ? end({ text: `${left.text} ${and(right.text)}`, cut: 'cut' in left && left.cut }) : NONE;
}

// "Reviewing" is a form of "review".
for (const key of [...actions.keys()]) if (/^\w+ing$/.test(key) && verbs(key).some((form) => form !== key && actions.has(form))) actions.delete(key);
