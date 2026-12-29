// How large the preview of a picture or a video is in a message. It is known before the file comes, so nothing jumps when it does.
import type { Attachment } from './types';

const WIDEST = 280;
const HIGHEST = 220;
// A long thin picture still has room for a press.
const LEAST = 72;
// The previews of several files are squares of one size.
const FEW = 138;
const MANY = 108;
export const TILE = 92;

// What has a picture to show. The other files show their name.
export const hasPicture = (file: Attachment) => (file.type === 'image' || file.type === 'video') && Boolean(file.attachment);

export function previewSize(file: Pick<Attachment, 'type' | 'width' | 'height'>): { width: number; height: number } {
	// Older files, and those of tools, do not tell their size.
	if (!file.width || !file.height) return file.type === 'video' ? { width: WIDEST, height: Math.round((WIDEST * 9) / 16) } : { width: 200, height: 150 };
	const scale = Math.min(1, WIDEST / file.width, HIGHEST / file.height);
	return { width: Math.max(LEAST, Math.round(file.width * scale)), height: Math.max(LEAST, Math.round(file.height * scale)) };
}

// The side of the squares, or nothing for one file, which keeps its own shape.
export const tileOf = (pictures: number) => (pictures < 2 ? undefined : pictures < 5 ? FEW : MANY);
