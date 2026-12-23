// Writes a zip for the tests, as Word and other programs do.
import { Blob as FileBlob } from 'node:buffer';
import { deflateRawSync } from 'node:zlib';

export function zipOf(files: Record<string, string>, options: { stored?: boolean } = {}): Uint8Array<ArrayBuffer> {
	const parts: Buffer[] = [];
	const list: Buffer[] = [];
	let at = 0;
	for (const [name, text] of Object.entries(files)) {
		const data = Buffer.from(text, 'utf8');
		const packed = options.stored ? data : deflateRawSync(data);
		const title = Buffer.from(name, 'utf8');
		// The header before a file has an extra part that the list at the end does not have.
		const extra = Buffer.alloc(4);
		const head = Buffer.alloc(30);
		head.writeUInt32LE(0x04034b50, 0);
		head.writeUInt16LE(options.stored ? 0 : 8, 8);
		head.writeUInt32LE(packed.length, 18);
		head.writeUInt32LE(data.length, 22);
		head.writeUInt16LE(title.length, 26);
		head.writeUInt16LE(extra.length, 28);
		const entry = Buffer.alloc(46);
		entry.writeUInt32LE(0x02014b50, 0);
		entry.writeUInt16LE(options.stored ? 0 : 8, 10);
		entry.writeUInt32LE(packed.length, 20);
		entry.writeUInt32LE(data.length, 24);
		entry.writeUInt16LE(title.length, 28);
		entry.writeUInt32LE(at, 42);
		parts.push(head, title, extra, packed);
		list.push(entry, title);
		at += head.length + title.length + extra.length + packed.length;
	}
	const listed = Buffer.concat(list);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(Object.keys(files).length, 10);
	end.writeUInt32LE(listed.length, 12);
	end.writeUInt32LE(at, 16);
	return new Uint8Array(Buffer.concat([...parts, listed, end]));
}

// The Blob of the test page has no stream, and the reader of a zip needs one.
export function fileOf(data: string | Uint8Array<ArrayBuffer>, name: string, type = ''): File {
	const blob = new FileBlob([data], { type });
	return Object.assign(blob, { name }) as unknown as File;
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';

export function docxOf(body: string, notes = '', styles = ''): Uint8Array<ArrayBuffer> {
	const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
	return zipOf({
		'[Content_Types].xml': '<Types/>',
		'word/document.xml': `${head}<w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>`,
		'word/styles.xml': styles ? `${head}<w:styles ${W}>${styles}</w:styles>` : '<broken',
		...(notes ? { 'word/footnotes.xml': `${head}<w:footnotes ${W}>${notes}</w:footnotes>` } : {}),
		'word/vbaProject.bin': 'macro'
	});
}
