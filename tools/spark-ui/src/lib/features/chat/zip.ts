// Reads the files in a zip. The list at its end tells where each one is and how it is packed.
export class ZipError extends Error {}

export interface UnzipOptions {
	// Only these files are unpacked.
	only?: (name: string) => boolean;
	// The most bytes that all of them may have after they are unpacked. A small zip can hold a huge file.
	limit: number;
}

async function unpack(data: Blob, limit: number): Promise<Blob> {
	const reader = data.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
	const parts: Uint8Array<ArrayBuffer>[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return new Blob(parts);
		size += value.length;
		if (size > limit) {
			await reader.cancel();
			throw new ZipError('size');
		}
		parts.push(value);
	}
}

export async function unzip(bytes: Uint8Array<ArrayBuffer>, { only, limit }: UnzipOptions): Promise<{ name: string; blob: Blob }[]> {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let end = bytes.length - 22;
	while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
	if (end < 0) throw new ZipError('zip');
	const result: { name: string; blob: Blob }[] = [];
	let left = limit;
	let at = view.getUint32(end + 16, true);
	for (let count = view.getUint16(end + 10, true); count > 0; count--) {
		if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw new ZipError('zip');
		const method = view.getUint16(at + 10, true);
		const packed = view.getUint32(at + 20, true);
		const nameLength = view.getUint16(at + 28, true);
		const local = view.getUint32(at + 42, true);
		const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
		at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
		if (only && !only(name)) continue;
		if ((method !== 0 && method !== 8) || local + 30 > bytes.length) throw new ZipError('zip');
		// The name and the extra part of the local header may have other lengths than the ones in the list.
		const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
		const data = new Blob([bytes.subarray(start, start + packed)]);
		if (method === 0 && data.size > left) throw new ZipError('size');
		const blob = method === 0 ? data : await unpack(data, left);
		left -= blob.size;
		result.push({ name, blob });
	}
	return result;
}
