// Conversations as one page, which the manager (or the browser) prints to a PDF file. It has no scripts, and loads nothing but the
// pictures of the conversations from the manager.
import { attachmentUrl } from '$lib/api/client';
import { directionOf, documentHtml, documentTree } from '$lib/features/chat/markdown';
import { isImage, type ExportDirection, type ExportDocument, type ExportPart, type ExportWords } from './document';

export type Draw = (source: string) => Promise<string | null>;

const CSS = `
@page{size:A4;margin:18mm 16mm 20mm;@bottom-center{content:counter(page) " / " counter(pages);direction:ltr;font:9px "Segoe UI",Arial,sans-serif;color:#5F6A7D}}
*{box-sizing:border-box}
body{margin:0;font:10.5pt/1.65 "Segoe UI",Arial,sans-serif;color:#252B36;background:#fff;overflow-wrap:anywhere}
.conv+.conv{break-before:page}
.conv>h1{margin:0;font-size:19pt;line-height:1.35}
.about{margin:6px 0 18px;padding-bottom:10px;border-bottom:1px solid #DDE1E8;color:#5F6A7D;font-size:9pt}
.msg{margin:0 0 16px}
.who{margin:0 0 2px;font-size:10.5pt;font-weight:700;break-after:avoid}
.user .body{padding:8px 12px;border-radius:8px;background:#F3F5F8}
.eng,.names{margin:6px 0 0;color:#5F6A7D;font-size:9pt}
.think{margin:0 0 10px;padding-inline-start:12px;border-inline-start:3px solid #DDE1E8;color:#5F6A7D}
.pics{display:flex;flex-wrap:wrap;gap:8px;margin:4px 0 8px}
.pics img{max-width:100%;max-height:110mm;border-radius:6px}
p{margin:0 0 8px}p:last-child{margin-bottom:0}
.plain{white-space:pre-wrap}
h1,h2,h3,h4,h5,h6{line-height:1.4;margin:14px 0 6px;break-after:avoid}
.body h1{font-size:15pt}.body h2{font-size:13.5pt}.body h3{font-size:12pt}.body h4,.body h5,.body h6{font-size:10.5pt}
ul,ol{margin:0 0 8px;padding-inline:22px 0}
blockquote{margin:0 0 8px;padding-inline-start:12px;border-inline-start:3px solid #DDE1E8;color:#48505F}
hr{border:0;border-top:1px solid #DDE1E8;margin:14px 0}
a{color:#0067A6}
code{font:9pt/1.55 Consolas,monospace;background:#F3F5F8;border-radius:3px;padding:0 3px;unicode-bidi:isolate}
pre{direction:ltr;text-align:left;margin:0 0 8px;padding:9px 12px;border-radius:6px;background:#F3F5F8;white-space:pre-wrap}
pre code{padding:0;background:none}
table{border-collapse:collapse;margin:0 0 8px;max-width:100%}
th,td{border:1px solid #CDD3DC;padding:4px 9px;text-align:start;vertical-align:top}
th{background:#F3F5F8}
tr,img,.drawing{break-inside:avoid}
.drawing{margin:0 0 8px}
.drawing svg{display:block;margin:auto;max-width:100%;max-height:220mm;height:auto}
ul.contains-task-list{list-style:none;padding-inline:6px 0}
math[display="block"]{margin-inline:auto}
math{font-family:"Cambria Math",math}
.hljs-comment,.hljs-quote{color:#5F6A7D}.hljs-keyword,.hljs-selector-tag,.hljs-literal,.hljs-type{color:#0067A6}.hljs-string,.hljs-attr,.hljs-addition{color:#1B7F3B}.hljs-number,.hljs-symbol{color:#9A5B00}.hljs-title,.hljs-name,.hljs-built_in{color:#7A3EB1}.hljs-deletion{color:#B3261E}
`;

const escape = (text: string) => text.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`);

// The text of a message as clean HTML, with its diagrams drawn.
export async function bodyHtml(text: string, direction: ExportDirection, draw: Draw): Promise<string> {
	const html = documentHtml(await documentTree(text, { colors: true, direction }));
	if (!html.includes('language-mermaid')) return html;
	const page = new DOMParser().parseFromString(html, 'text/html');
	for (const code of page.querySelectorAll('pre > code.language-mermaid')) {
		const svg = await draw(code.textContent ?? '');
		if (!svg) continue;
		const box = page.createElement('div');
		box.className = 'drawing';
		// Cleaned by mermaid.ts.
		box.innerHTML = svg;
		code.parentElement!.replaceWith(box);
	}
	return page.body.innerHTML;
}

export interface HtmlOptions {
	direction: ExportDirection;
	files: boolean;
	// Messages of the user show as Markdown, as in the chat.
	userMarkdown: boolean;
	draw: Draw;
}

async function partHtml(part: ExportPart, words: ExportWords, options: HtmlOptions): Promise<string> {
	const dir = (text: string) => `dir="${options.direction === 'auto' ? (directionOf(text) ?? words.dir) : options.direction}"`;
	const pictures = options.files ? part.files.filter(isImage) : [];
	const names = part.files.filter((file) => !pictures.includes(file)).map((file) => file.name);
	const text = part.who === 'user' && !options.userMarkdown
		? `<p class="plain" ${dir(part.text)}>${escape(part.text)}</p>`
		: await bodyHtml(part.text, options.direction, options.draw);
	return [
		`<section class="msg ${part.who}"><p class="who" ${dir(part.name)}>${escape(part.name)}</p>`,
		pictures.length ? `<div class="pics">${pictures.map((file) => `<img src="${escape(attachmentUrl(file.attachment!))}" alt="${escape(file.name)}">`).join('')}</div>` : '',
		part.thinking ? `<div class="think"><p><b>${escape(words.thinking)}</b></p>${await bodyHtml(part.thinking, options.direction, options.draw)}</div>` : '',
		part.text ? `<div class="body" ${dir(part.text)}>${text}</div>` : '',
		names.length ? `<p class="names">${escape(`${words.files}: ${names.join(', ')}`)}</p>` : '',
		part.engine ? `<p class="eng">${escape(part.engine)}</p>` : '',
		'</section>'
	].join('');
}

export async function conversationHtml(document: ExportDocument, words: ExportWords, options: HtmlOptions): Promise<string> {
	const dir = options.direction === 'auto' ? words.dir : options.direction;
	const parts: string[] = [];
	for (const part of document.parts) parts.push(await partHtml(part, words, options));
	return `<article class="conv" dir="${dir}"><h1 dir="${options.direction === 'auto' ? (directionOf(document.title) ?? dir) : dir}">${escape(document.title)}</h1><p class="about">${escape(document.about)}</p>${parts.join('')}</article>`;
}

export function pageHtml(title: string, articles: readonly string[], words: ExportWords): string {
	return `<!doctype html><html lang="${words.locale}" dir="${words.dir}"><head><meta charset="utf-8"><title>${escape(title)}</title><style>${CSS}</style></head><body>${articles.join('')}</body></html>`;
}
