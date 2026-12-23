// Writes a zip, for a Word file and for an export of several files.
export interface ZipEntry {
	name: string;
	data: Blob | string;
}

// The plain format, which every program opens, ends at these.
const MOST_FILES = 0xffff;
const MOST_BYTES = 0xffffffff;
// 1980, the first year that a zip can hold: the time of the files says nothing.
const DATE = (1 << 5) | 1;

const TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
	let value = byte;
	for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
	return value >>> 0;
});

export function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (const byte of bytes) crc = TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}

function numbers(...values: [size: 2 | 4, value: number][]): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(values.reduce((total, [size]) => total + size, 0));
	const view = new DataView(bytes.buffer);
	let at = 0;
	for (const [size, value] of values) {
		if (size === 2) view.setUint16(at, value, true);
		else view.setUint32(at, value, true);
		at += size;
	}
	return bytes;
}

export async function zipFiles(entries: readonly ZipEntry[], type = 'application/zip', signal?: AbortSignal): Promise<Blob> {
	if (entries.length > MOST_FILES) throw new Error('zip: too many files');
	const parts: (Blob | Uint8Array<ArrayBuffer>)[] = [];
	const list: Uint8Array<ArrayBuffer>[] = [];
	let at = 0;
	for (const entry of entries) {
		signal?.throwIfAborted();
		const blob = typeof entry.data === 'string' ? new Blob([entry.data]) : entry.data;
		const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
		const packed = await new Response(blob.stream().pipeThrough(new CompressionStream('deflate-raw'))).blob();
		// A picture is packed already.
		const smaller = packed.size < blob.size;
		const data = smaller ? packed : blob;
		const name = new TextEncoder().encode(entry.name) as Uint8Array<ArrayBuffer>;
		// 0x800: the name is UTF-8.
		const about: [2 | 4, number][] = [[2, 20], [2, 0x800], [2, smaller ? 8 : 0], [2, 0], [2, DATE], [4, crc], [4, data.size], [4, blob.size], [2, name.length], [2, 0]];
		const head = numbers([4, 0x04034b50], ...about);
		list.push(numbers([4, 0x02014b50], [2, 20], ...about, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]), name);
		parts.push(head, name, data);
		at += head.length + name.length + data.size;
		if (at > MOST_BYTES) throw new Error('zip: too large');
	}
	const size = list.reduce((total, part) => total + part.length, 0);
	return new Blob([...parts, ...list, numbers([4, 0x06054b50], [2, 0], [2, 0], [2, entries.length], [2, entries.length], [4, size], [4, at], [2, 0])], { type });
}

// A name that no other file of the same folder has. Windows sees no difference between capital and small letters.
export function freeName(taken: Set<string>, stem: string, extension = ''): string {
	for (let number = 1; ; number++) {
		const name = `${stem}${number > 1 ? ` (${number})` : ''}${extension}`;
		if (taken.has(name.toLowerCase())) continue;
		taken.add(name.toLowerCase());
		return name;
	}
}
