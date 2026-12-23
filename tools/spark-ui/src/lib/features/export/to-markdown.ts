// A conversation as Markdown: the text as the model wrote it.
import { isImage, type ExportDocument, type ExportWords } from './document';
import type { Attachment } from '$lib/features/chat/types';

// A name or a title inside Markdown, where some characters have a meaning.
const plain = (text: string) => text.replace(/\s+/g, ' ').replace(/[\\`*_[\]<>#]/g, '\\$&');

const quote = (text: string) => text.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n');

// placeOf: where the file of an attachment is, beside this one. Without it only its name shows.
export function toMarkdown(document: ExportDocument, words: ExportWords, placeOf: (file: Attachment) => string | undefined): string {
	const blocks = [`# ${plain(document.title)}`, `*${plain(document.about)}*`];
	for (const part of document.parts) {
		blocks.push(`**${plain(part.who === 'user' ? part.name : words.answer === part.name ? part.name : `${words.answer} (${part.name})`)}:**`);
		const links = part.files.map((file) => {
			const place = placeOf(file);
			return place ? `${isImage(file) ? '!' : ''}[${plain(file.name)}](<${place}>)` : plain(file.name);
		});
		if (links.length) blocks.push(`${words.files}: ${links.join(', ')}`);
		if (part.thinking) blocks.push(quote(`**${words.thinking}:**\n\n${part.thinking}`));
		if (part.text) blocks.push(part.text);
		if (part.engine) blocks.push(`*${plain(part.engine)}*`);
	}
	return `${blocks.join('\n\n')}\n`;
}
