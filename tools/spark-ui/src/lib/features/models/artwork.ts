const MAX_FILE = 12 * 1024 * 1024;
const MAX_SIDE = 8192;
const MAX_PIXELS = 24_000_000;
const OUTPUT_SIDE = 384;

type ImageInfo = [type: string, width: number, height: number];

function jpeg(bytes: DataView): ImageInfo | undefined {
	for (let at = 2; at + 8 <= bytes.byteLength;) {
		if (bytes.getUint8(at++) !== 0xff) return;
		while (at < bytes.byteLength && bytes.getUint8(at) === 0xff) at++;
		if (at + 7 > bytes.byteLength) return;
		const marker = bytes.getUint8(at++);
		const length = bytes.getUint16(at);
		if (marker === 0xda || length < 2 || at + length > bytes.byteLength) return;
		if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 8) {
			return ['image/jpeg', bytes.getUint16(at + 5), bytes.getUint16(at + 3)];
		}
		at += length;
	}
}

function imageInfo(buffer: ArrayBuffer): ImageInfo | undefined {
	const bytes = new DataView(buffer);
	if (bytes.byteLength < 25) return;
	if (bytes.getUint32(0) === 0x89504e47 && bytes.getUint32(4) === 0x0d0a1a0a && bytes.getUint32(12) === 0x49484452) {
		return ['image/png', bytes.getUint32(16), bytes.getUint32(20)];
	}
	if (bytes.getUint16(0) === 0xffd8) return jpeg(bytes);
	if (bytes.byteLength < 30 || bytes.getUint32(0) !== 0x52494646 || bytes.getUint32(8) !== 0x57454250) return;
	const chunk = bytes.getUint32(12);
	if (chunk === 0x56503858) {
		const read24 = (at: number) => bytes.getUint16(at, true) + bytes.getUint8(at + 2) * 65536;
		return ['image/webp', read24(24) + 1, read24(27) + 1];
	}
	if (chunk === 0x5650384c && bytes.getUint8(20) === 0x2f) {
		const size = bytes.getUint32(21, true);
		return ['image/webp', (size & 0x3fff) + 1, ((size >>> 14) & 0x3fff) + 1];
	}
	if (chunk === 0x56503820 && bytes.getUint8(23) === 0x9d && bytes.getUint16(24) === 0x012a) {
		return ['image/webp', bytes.getUint16(26, true) & 0x3fff, bytes.getUint16(28, true) & 0x3fff];
	}
}

export async function prepareModelImage(file: File): Promise<{ blob: Blob; canvas: HTMLCanvasElement }> {
	if (!file.size || file.size > MAX_FILE) throw new Error('size');
	const buffer = await file.arrayBuffer();
	const info = imageInfo(buffer);
	if (!info) throw new Error('format');
	const [type, width, height] = info;
	if (!width || !height || width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) throw new Error('size');
	const bitmap = await createImageBitmap(new Blob([buffer], { type }));
	try {
		const scale = Math.min(1, OUTPUT_SIDE / Math.max(bitmap.width, bitmap.height));
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(bitmap.width * scale));
		canvas.height = Math.max(1, Math.round(bitmap.height * scale));
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('format');
		ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		const blob = await new Promise<Blob>((resolve, reject) => {
			canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('format')), 'image/png');
		});
		return { blob, canvas };
	} finally {
		bitmap.close();
	}
}
