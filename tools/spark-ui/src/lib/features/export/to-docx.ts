// A conversation as a Word file (.docx): a zip of a few XML files. Each paragraph has its own direction, and inside it the Hebrew and
// the English words are separate runs, as Word itself writes them; without that, Word shows them in the wrong order and font.
import type { Element, ElementContent, Root } from 'hast';
import { directionOf, documentTree, textOf } from '$lib/features/chat/markdown';
import { isImage, type ExportDirection, type ExportDocument, type ExportWords } from './document';
import { zipFiles, type ZipEntry } from './zip-writer';
import type { Attachment } from '$lib/features/chat/types';

export interface Picture {
	data: Blob;
	extension: 'png' | 'jpeg' | 'gif';
	width: number;
	height: number;
}

export interface DocxOptions {
	direction: ExportDirection;
	files: boolean;
	userMarkdown: boolean;
	picture: (file: Attachment) => Promise<Picture | null>;
	// A Mermaid diagram as a picture. null: its code shows.
	drawing: (source: string) => Promise<Picture | null>;
}

type Direction = 'rtl' | 'ltr';

interface Style {
	bold?: boolean;
	italic?: boolean;
	strike?: boolean;
	code?: boolean;
	raised?: boolean;
	link?: boolean;
}

// Where a block is: inside a list, a quote or a table cell.
interface Place {
	dir: Direction;
	list?: { id: number; level: number };
	// The first paragraph of a list item has its number or bullet.
	marked?: boolean;
	quote?: number;
}

const PIXEL = 9525;
// The text area of an A4 page with these margins, in pixels.
const MOST_WIDTH = 640;
const MOST_HEIGHT = 820;
const NAMESPACES = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const RELATION = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// XML has no place for most control characters, or for half of a surrogate pair.
export function xmlText(text: string): string {
	return text
		.toWellFormed()
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
		.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);
}

const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

// A word in Hebrew, a word or a number of any other language with the signs inside it (1.2GB), or what is between them.
const PIECES = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]+|(?:(?![\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF])[\p{L}\p{N}])+(?:[^\s\p{L}\p{N}](?:(?![\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF])[\p{L}\p{N}])+)*|[^\p{L}\p{N}]+/gu;

// Splits a text into pieces of one direction. Spaces and signs go with the words on both sides of them, or with the paragraph.
export function splitByDirection(text: string, base: Direction): { text: string; rtl: boolean }[] {
	const pieces = text.match(PIECES) ?? [];
	const kinds = pieces.map((piece): Direction | null => (RTL.test(piece) ? 'rtl' : /\p{L}/u.test(piece) ? 'ltr' : null));
	const result: { text: string; rtl: boolean }[] = [];
	for (const [index, piece] of pieces.entries()) {
		let kind = kinds[index]!;
		if (!kind) {
			const before = kinds.slice(0, index).findLast((item) => item) ?? base;
			const after = kinds.slice(index + 1).find((item) => item) ?? base;
			kind = before === after ? before : base;
		}
		const last = result.at(-1);
		if (last && last.rtl === (kind === 'rtl')) last.text += piece;
		else result.push({ text: piece, rtl: kind === 'rtl' });
	}
	return result;
}

class Writer {
	readonly media: ZipEntry[] = [];
	readonly relations: string[] = [];
	readonly numbers: string[] = [];
	#pictures = 0;

	constructor(private readonly options: DocxOptions) {}

	#relate(type: string, target: string, outside = false): string {
		const id = `rel${this.relations.length + 1}`;
		this.relations.push(`<Relationship Id="${id}" Type="${RELATION}/${type}" Target="${xmlText(target)}"${outside ? ' TargetMode="External"' : ''}/>`);
		return id;
	}

	run(text: string, dir: Direction, style: Style = {}): string {
		return splitByDirection(text, dir).map((piece) => {
			const { bold, italic, strike, code, raised, link } = style;
			const about = [
				link ? '<w:rStyle w:val="Hyperlink"/>' : code ? '<w:rStyle w:val="CodeText"/>' : '',
				bold ? '<w:b/><w:bCs/>' : '',
				italic ? '<w:i/><w:iCs/>' : '',
				strike ? '<w:strike/>' : '',
				raised ? '<w:vertAlign w:val="superscript"/>' : '',
				piece.rtl ? '<w:rtl/>' : ''
			].join('');
			const inside = piece.text.split(/(\n|\t)/).map((part) => (part === '\n' ? '<w:br/>' : part === '\t' ? '<w:tab/>' : part ? `<w:t xml:space="preserve">${xmlText(part)}</w:t>` : '')).join('');
			return inside ? `<w:r>${about ? `<w:rPr>${about}</w:rPr>` : ''}${inside}</w:r>` : '';
		}).join('');
	}

	paragraph(runs: string, place: Place, style = '', more = ''): string {
		const { dir, list, marked, quote } = place;
		// The order of the parts is fixed by the format.
		const about = [
			style ? `<w:pStyle w:val="${style}"/>` : quote ? '<w:pStyle w:val="Quote"/>' : list ? '<w:pStyle w:val="ListParagraph"/>' : '',
			list && marked ? `<w:numPr><w:ilvl w:val="${list.level}"/><w:numId w:val="${list.id}"/></w:numPr>` : '',
			dir === 'rtl' ? '<w:bidi/>' : '',
			list && !marked ? `<w:ind w:left="${(list.level + 1) * 420}"/>` : quote && quote > 1 ? `<w:ind w:left="${quote * 280}"/>` : '',
			more
		].join('');
		return `<w:p>${about ? `<w:pPr>${about}</w:pPr>` : ''}${runs}</w:p>`;
	}

	image(picture: Picture, name: string): string {
		const number = ++this.#pictures;
		const file = `media/image${number}.${picture.extension}`;
		this.media.push({ name: `word/${file}`, data: picture.data });
		const scale = Math.min(1, MOST_WIDTH / picture.width, MOST_HEIGHT / picture.height);
		const size = [picture.width, picture.height].map((value) => Math.max(1, Math.round(value * scale)) * PIXEL);
		const text = xmlText(name);
		return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${size[0]}" cy="${size[1]}"/><wp:docPr id="${number}" name="Picture ${number}" descr="${text}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${number}" name="Picture ${number}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${this.#relate('image', file)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${size[0]}" cy="${size[1]}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
	}

	#inline(nodes: readonly ElementContent[], dir: Direction, style: Style): string {
		return nodes.map((node, index) => {
			const before = nodes[index - 1];
			const afterBreak = before?.type === 'element' && before.tagName === 'br';
			if (node.type === 'text') return this.run(style.code ? node.value : (afterBreak ? node.value.trimStart() : node.value).replace(/\s+/g, ' '), dir, style);
			if (node.type !== 'element') return '';
			switch (node.tagName) {
				case 'strong':
					return this.#inline(node.children, dir, { ...style, bold: true });
				case 'em':
					return this.#inline(node.children, dir, { ...style, italic: true });
				case 'del':
					return this.#inline(node.children, dir, { ...style, strike: true });
				case 'sup':
					return this.#inline(node.children, dir, { ...style, raised: true });
				case 'code':
					return this.#inline(node.children, 'ltr', { ...style, code: true });
				case 'br':
					return '<w:r><w:br/></w:r>';
				case 'img':
					// A picture from the internet is not loaded: its address shows.
					return this.run([node.properties.alt, node.properties.src].filter(Boolean).join(': '), dir, style);
				case 'a': {
					const target = String(node.properties.href ?? '');
					if (!/^(https?:|mailto:)/i.test(target)) return this.#inline(node.children, dir, style);
					return `<w:hyperlink r:id="${this.#relate('hyperlink', target, true)}">${this.#inline(node.children, dir, { ...style, link: true })}</w:hyperlink>`;
				}
				default:
					return this.#inline(node.children, dir, style);
			}
		}).join('');
	}

	#table(node: Element, place: Place): string {
		const rows: Element[] = [];
		const find = (parent: Element) => {
			for (const child of parent.children) {
				if (child.type !== 'element') continue;
				if (child.tagName === 'tr') rows.push(child);
				else find(child);
			}
		};
		find(node);
		const dir = (node.properties.dir as Direction | undefined) ?? place.dir;
		const cells = (row: Element) => row.children.filter((child): child is Element => child.type === 'element');
		const columns = Math.max(1, ...rows.map((row) => cells(row).length));
		const width = Math.floor(9600 / columns);
		const body = rows.map((row) => {
			const inside = cells(row).map((cell) => {
				const head = cell.tagName === 'th';
				const own = (cell.properties.dir as Direction | undefined) ?? dir;
				const align = String(cell.properties.align ?? '');
				// In a paragraph from right to left, "left" is the side where it starts.
				const side = align === 'center' ? 'center' : align && (align === 'left') !== (own === 'ltr') ? 'right' : '';
				return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="F3F5F8"/>' : ''}</w:tcPr>${this.paragraph(this.#inline(cell.children, own, head ? { bold: true } : {}), { dir: own }, 'TableText', side ? `<w:jc w:val="${side}"/>` : '')}</w:tc>`;
			});
			while (inside.length < columns) inside.push(`<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr><w:p/></w:tc>`);
			const head = cells(row).every((cell) => cell.tagName === 'th');
			return `<w:tr><w:trPr><w:cantSplit/>${head ? '<w:tblHeader/>' : ''}</w:trPr>${inside.join('')}</w:tr>`;
		});
		// Word joins two tables that touch, so a small paragraph follows each one.
		return `<w:tbl><w:tblPr><w:tblStyle w:val="Grid"/>${dir === 'rtl' ? '<w:bidiVisual/>' : ''}<w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${width}"/>`.repeat(columns)}</w:tblGrid>${body.join('')}</w:tbl><w:p><w:pPr><w:spacing w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>`;
	}

	async #code(node: Element, place: Place): Promise<string> {
		const code = node.children.find((child): child is Element => child.type === 'element' && child.tagName === 'code');
		const classes = (code?.properties.className as string[] | undefined) ?? [];
		const text = textOf(code ?? node).replace(/\n$/, '');
		if (classes.includes('language-mermaid')) {
			const picture = await this.options.drawing(text);
			if (picture) return this.paragraph(this.image(picture, ''), { ...place, marked: false }, '', '<w:jc w:val="center"/>');
		}
		return this.paragraph(this.run(text.replace(/\r\n?/g, '\n'), 'ltr'), { dir: 'ltr' }, 'Code');
	}

	async #list(node: Element, place: Place): Promise<string> {
		const level = Math.min(8, place.list ? place.list.level + 1 : 0);
		const ordered = node.tagName === 'ol';
		// Each list is a numbering of its own, so it starts again from its first number.
		const id = this.numbers.length + 1;
		const start = Number(node.properties.start ?? 1);
		this.numbers.push(`<w:num w:numId="${id}"><w:abstractNumId w:val="${ordered ? 1 : 0}"/>${ordered ? `<w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="${Number.isSafeInteger(start) && start >= 0 && start < 0x7fffffff ? start : 1}"/></w:lvlOverride>` : ''}</w:num>`);
		const dir = (node.properties.dir as Direction | undefined) ?? place.dir;
		const parts: string[] = [];
		for (const item of node.children) {
			if (item.type === 'element') parts.push(await this.#item(item.children, { ...place, dir, list: { id, level }, marked: true }));
		}
		return parts.join('');
	}

	// An item holds words, blocks, or both.
	async #item(nodes: readonly ElementContent[], place: Place): Promise<string> {
		const parts: string[] = [];
		let words: ElementContent[] = [];
		const next = (): Place => ({ ...place, marked: parts.length === 0 });
		const flush = () => {
			if (words.some((node) => node.type === 'element' || (node.type === 'text' && node.value.trim()))) parts.push(this.paragraph(this.#inline(trim(words), place.dir, {}), next()));
			words = [];
		};
		for (const node of nodes) {
			if (node.type === 'element' && BLOCKS.has(node.tagName)) {
				flush();
				// A list, a table or code cannot carry the number of the item.
				if (!parts.length && node.tagName !== 'p' && !/^h\d$/.test(node.tagName)) parts.push(this.paragraph('', next()));
				parts.push(await this.block(node, next()));
			} else words.push(node);
		}
		flush();
		return parts.join('') || this.paragraph('', next());
	}

	async block(node: Element, place: Place): Promise<string> {
		const own: Place = { ...place, dir: (node.properties.dir as Direction | undefined) ?? place.dir };
		switch (node.tagName) {
			case 'h1':
			case 'h2':
			case 'h3':
			case 'h4':
			case 'h5':
			case 'h6':
				// The first two levels are the conversation and who speaks.
				return this.paragraph(this.#inline(node.children, own.dir, {}), own, `Heading${Math.min(6, Number(node.tagName[1]) + 2)}`);
			case 'pre':
				return this.#code(node, place);
			case 'ul':
			case 'ol':
				return this.#list(node, own);
			case 'table':
				return this.#table(node, own);
			case 'hr':
				return this.paragraph('', { dir: 'ltr' }, '', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="DDE1E8"/></w:pBdr>');
			case 'blockquote':
				return this.blocks(node.children, { ...own, quote: (place.quote ?? 0) + 1 });
			case 'section':
			case 'div':
				return this.blocks(node.children, own);
			default:
				return this.paragraph(this.#inline(trim(node.children), own.dir, {}), own);
		}
	}

	async blocks(nodes: readonly (ElementContent | Root['children'][number])[], place: Place): Promise<string> {
		const parts: string[] = [];
		for (const node of nodes) if (node.type === 'element') parts.push(await this.block(node, place));
		return parts.join('');
	}
}

const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'ul', 'ol', 'table', 'hr', 'blockquote', 'section', 'div']);

// The line ends that the reader of Markdown leaves at the two ends of an item.
function trim(nodes: readonly ElementContent[]): ElementContent[] {
	const result = [...nodes];
	const first = result[0];
	if (first?.type === 'text') result[0] = { ...first, value: first.value.trimStart() };
	const last = result.at(-1);
	if (last?.type === 'text') result[result.length - 1] = { ...last, value: last.value.trimEnd() };
	return result;
}

const heading = (level: number, size: number) => `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${level < 3 ? 240 : 160}" w:after="60"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;

const STYLES = `${HEAD}<w:styles ${NAMESPACES}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Segoe UI" w:hAnsi="Segoe UI" w:eastAsia="Segoe UI" w:cs="Segoe UI"/><w:color w:val="252B36"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="en-US" w:eastAsia="en-US" w:bidi="he-IL"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/></w:style>
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
${heading(1, 38)}${heading(2, 23)}${heading(3, 30)}${heading(4, 27)}${heading(5, 24)}${heading(6, 21)}
<w:style w:type="paragraph" w:styleId="About"><w:name w:val="About"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:color w:val="5F6A7D"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:ind w:left="280"/></w:pPr><w:rPr><w:color w:val="5F6A7D"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="60"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="40" w:after="40"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F5F8"/><w:spacing w:line="252" w:lineRule="auto"/><w:jc w:val="left"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:noProof/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="CodeText"><w:name w:val="Code Text"/><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:noProof/><w:sz w:val="19"/><w:szCs w:val="19"/><w:shd w:val="clear" w:color="auto" w:fill="F3F5F8"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0067A6"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="Grid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="CDD3DC"/>`).join('')}</w:tblBorders></w:tblPr></w:style></w:styles>`;

function numbering(lists: readonly string[]): string {
	const kind = (id: number, format: string, text: (level: number) => string) => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, level) => `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text(level)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(level + 1) * 420}" w:hanging="320"/></w:pPr></w:lvl>`).join('')}</w:abstractNum>`;
	return `${HEAD}<w:numbering ${NAMESPACES}>${kind(0, 'bullet', (level) => ['\u2022', '\u25e6', '\u25aa'][level % 3]!)}${kind(1, 'decimal', (level) => `%${level + 1}.`)}${lists.join('')}</w:numbering>`;
}

const field = (name: string) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${name} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;

export async function toDocx(document: ExportDocument, words: ExportWords, options: DocxOptions, signal?: AbortSignal): Promise<Blob> {
	const writer = new Writer(options);
	const base: Direction = options.direction === 'auto' ? words.dir : options.direction;
	const dirOf = (text: string): Direction => (options.direction === 'auto' ? (directionOf(text) ?? base) : options.direction);
	const markdown = async (text: string, place: Partial<Place> = {}) => writer.blocks((await documentTree(text, { colors: false, direction: options.direction })).children, { dir: dirOf(text), ...place });
	const line = (text: string, style: string) => writer.paragraph(writer.run(text, dirOf(text)), { dir: dirOf(text) }, style);
	const body = [line(document.title, 'Heading1'), line(document.about, 'About')];
	for (const part of document.parts) {
		signal?.throwIfAborted();
		body.push(line(part.name, 'Heading2'));
		const names: string[] = [];
		for (const file of part.files) {
			const picture = options.files && isImage(file) ? await options.picture(file) : null;
			if (picture) body.push(writer.paragraph(writer.image(picture, file.name), { dir: base }));
			else names.push(file.name);
		}
		if (part.thinking) body.push(writer.paragraph(writer.run(words.thinking, base, { bold: true }), { dir: base, quote: 1 }), await markdown(part.thinking, { quote: 1 }));
		if (part.text) {
			body.push(part.who === 'user' && !options.userMarkdown
				? writer.paragraph(writer.run(part.text.replace(/\r\n?/g, '\n'), dirOf(part.text)), { dir: dirOf(part.text) })
				: await markdown(part.text));
		}
		if (names.length) body.push(line(`${words.files}: ${names.join(', ')}`, 'About'));
		if (part.engine) body.push(line(part.engine, 'About'));
	}
	const footer = writer.relations.length + 1;
	const section = `<w:sectPr><w:footerReference w:type="default" r:id="rel${footer}"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:right="1150" w:bottom="1150" w:left="1150" w:header="560" w:footer="560" w:gutter="0"/>${base === 'rtl' ? '<w:bidi/>' : ''}</w:sectPr>`;
	const relations = [
		...writer.relations,
		`<Relationship Id="rel${footer}" Type="${RELATION}/footer" Target="footer1.xml"/>`,
		`<Relationship Id="rel${footer + 1}" Type="${RELATION}/styles" Target="styles.xml"/>`,
		`<Relationship Id="rel${footer + 2}" Type="${RELATION}/numbering" Target="numbering.xml"/>`
	];
	const RELATIONS = 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
	const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
	return zipFiles([
		{ name: '[Content_Types].xml', data: `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="${WORD}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${WORD}.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="${WORD}.numbering+xml"/><Override PartName="/word/footer1.xml" ContentType="${WORD}.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>` },
		{ name: '_rels/.rels', data: `${HEAD}<Relationships ${RELATIONS}><Relationship Id="rel1" Type="${RELATION}/officeDocument" Target="word/document.xml"/><Relationship Id="rel2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>` },
		{ name: 'docProps/core.xml', data: `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlText(document.title)}</dc:title><dc:creator>Spark Edge</dc:creator></cp:coreProperties>` },
		{ name: 'word/document.xml', data: `${HEAD}<w:document ${NAMESPACES}><w:body>${body.join('')}${section}</w:body></w:document>` },
		{ name: 'word/styles.xml', data: STYLES },
		{ name: 'word/numbering.xml', data: numbering(writer.numbers) },
		{ name: 'word/footer1.xml', data: `${HEAD}<w:ftr ${NAMESPACES}><w:p><w:pPr><w:pStyle w:val="About"/><w:jc w:val="center"/></w:pPr>${field('PAGE')}<w:r><w:t xml:space="preserve"> / </w:t></w:r>${field('NUMPAGES')}</w:p></w:ftr>` },
		{ name: 'word/_rels/document.xml.rels', data: `${HEAD}<Relationships ${RELATIONS}>${relations.join('')}</Relationships>` },
		...writer.media
	], `${WORD}.document`, signal);
}
