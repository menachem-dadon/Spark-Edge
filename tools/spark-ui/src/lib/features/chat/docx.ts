// Reads the text of a Word file (.docx): a zip with XML inside. Only the text of the document and of its notes is read. Macros,
// links and objects are never opened.
import { unzip } from './zip';

// The XML of a long book is about 20 MB. Anything far above it is a broken or a hostile file.
const MOST_BYTES = 128 * 1024 * 1024;
const PARTS = /^word\/(document\d*|footnotes|endnotes|styles)\.xml$/;

export class DocxError extends Error {}

function parse(xml: string): Element {
	// Word never writes a DOCTYPE. A file that has one may try to grow without an end.
	if (/<!DOCTYPE/i.test(xml.slice(0, 4096))) throw new DocxError('doctype');
	const document = new DOMParser().parseFromString(xml, 'application/xml');
	if (document.getElementsByTagName('parsererror').length > 0) throw new DocxError('xml');
	return document.documentElement;
}

const childrenOf = (node: Element, name: string) => [...node.children].filter((child) => child.localName === name);
const valueOf = (node: Element | undefined, name: string) => (node ? ([...node.attributes].find((attribute) => attribute.localName === name)?.value ?? '') : '');

interface Style {
	level: number;
	list: boolean;
}
type Styles = Map<string, Style>;

const headingLevel = (name: string) => Number(/^heading ?([1-6])$/i.exec(name)?.[1] ?? 0);

const isList = (settings: Element | undefined) => {
	const numbering = settings && childrenOf(settings, 'numPr')[0];
	// The number 0 takes a paragraph out of the list of its style.
	return numbering ? valueOf(childrenOf(numbering, 'numId')[0], 'val') !== '0' : undefined;
};

// A paragraph has only the id of its style. Word in Hebrew gives the headings ids like "1", and only their names are the same in
// every language.
function stylesOf(root: Element | null): Styles {
	const styles: Styles = new Map();
	for (const style of root ? childrenOf(root, 'style') : []) {
		const name = valueOf(childrenOf(style, 'name')[0], 'val');
		styles.set(valueOf(style, 'styleId'), { level: headingLevel(name), list: isList(childrenOf(style, 'pPr')[0]) ?? false });
	}
	return styles;
}

function inline(node: Element, styles: Styles): string {
	let text = '';
	for (const child of node.children) {
		switch (child.localName) {
			case 't':
				text += child.textContent ?? '';
				break;
			case 'tab':
				text += '\t';
				break;
			case 'br':
			case 'cr':
				text += '\n';
				break;
			case 'noBreakHyphen':
				text += '-';
				break;
			case 'footnoteReference':
			case 'endnoteReference':
				text += `[^${child.localName === 'endnoteReference' ? 'e' : ''}${valueOf(child, 'id')}]`;
				break;
			// The settings of the text, what was deleted from it, and the second form of a shape that Word writes for older programs.
			case 'pPr':
			case 'rPr':
			case 'del':
			case 'moveFrom':
			case 'Fallback':
				break;
			case 'txbxContent':
				text += `\n${blocks(child, styles)}\n`;
				break;
			default:
				text += inline(child, styles);
		}
	}
	return text;
}

function paragraph(node: Element, styles: Styles): string {
	const text = inline(node, styles).trimEnd();
	if (!text.trim()) return '';
	const settings = childrenOf(node, 'pPr')[0];
	const id = valueOf(settings && childrenOf(settings, 'pStyle')[0], 'val');
	const style = styles.get(id);
	const level = style?.level || headingLevel(id);
	if (level) return `${'#'.repeat(level)} ${text.trim()}`;
	return (isList(settings) ?? style?.list) ? `- ${text.trim()}` : text;
}

function table(node: Element, styles: Styles): string {
	const rows = childrenOf(node, 'tr').map((row) => childrenOf(row, 'tc').map((cell) => blocks(cell, styles).replace(/\s*\n\s*/g, ' ').replaceAll('|', '\\|').trim()));
	const lines = rows.filter((cells) => cells.length > 0).map((cells) => `| ${cells.join(' | ')} |`);
	const first = rows.find((cells) => cells.length > 0);
	if (first) lines.splice(1, 0, `|${' --- |'.repeat(first.length)}`);
	return lines.join('\n');
}

function blocks(node: Element, styles: Styles): string {
	const result: string[] = [];
	for (const child of node.children) {
		const text = child.localName === 'p' ? paragraph(child, styles) : child.localName === 'tbl' ? table(child, styles) : ['sdt', 'sdtContent', 'ins', 'moveTo', 'customXml', 'smartTag'].includes(child.localName) ? blocks(child, styles) : '';
		if (text) result.push(text);
	}
	return result.join('\n\n');
}

function notes(root: Element, name: string, mark: string, styles: Styles): string[] {
	return childrenOf(root, name).flatMap((note) => {
		// The lines that separate the notes from the page are kept as notes with a type.
		const text = valueOf(note, 'type') ? '' : blocks(note, styles).trim();
		return text ? [`[^${mark}${valueOf(note, 'id')}]: ${text}`] : [];
	});
}

export async function readDocx(file: Blob): Promise<string> {
	const entries = await unzip(new Uint8Array(await file.arrayBuffer()), { only: (name) => PARTS.test(name), limit: MOST_BYTES });
	const part = async (name: RegExp) => {
		const entry = entries.find((item) => name.test(item.name));
		return entry ? parse(await entry.blob.text()) : null;
	};
	const body = (await part(/document/))?.getElementsByTagNameNS('*', 'body')[0];
	if (!body) throw new DocxError('document');
	// Without its styles, a document still has all of its text.
	const styles = stylesOf(await part(/styles/).catch(() => null));
	const footnotes = await part(/footnotes/);
	const endnotes = await part(/endnotes/);
	return [blocks(body, styles), ...(footnotes ? notes(footnotes, 'footnote', '', styles) : []), ...(endnotes ? notes(endnotes, 'endnote', 'e', styles) : [])].filter(Boolean).join('\n\n');
}
