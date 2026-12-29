// One picture out of a video, with its size and its length. It loads with the first video.
import { attachmentUrl } from '$lib/api/client';

export interface VideoLook {
	width: number;
	height: number;
	// A recording that was made in a browser may not tell its length.
	seconds?: number;
	// The address of the picture.
	poster: string;
}

const WAIT_MS = 15_000;
const SEEK_MS = 3000;
// Two dots of the picture for each dot of the largest preview.
const LONGEST = 560;

function event(video: HTMLVideoElement, name: 'loadeddata' | 'seeked', wait: number): Promise<void> {
	return new Promise((done, failed) => {
		const timer = setTimeout(() => failed(new Error('video')), wait);
		const end = (act: () => void) => () => {
			clearTimeout(timer);
			act();
		};
		video.addEventListener(name, end(done), { once: true });
		video.addEventListener('error', end(() => failed(new Error('video'))), { once: true });
	});
}

async function lookAt(address: string): Promise<VideoLook> {
	const video = document.createElement('video');
	video.muted = true;
	video.preload = 'auto';
	try {
		const loaded = event(video, 'loadeddata', WAIT_MS);
		video.src = address;
		await loaded;
		const { videoWidth: width, videoHeight: height, duration } = video;
		if (!width || !height) throw new Error('video');
		const seconds = Number.isFinite(duration) && duration > 0 ? duration : undefined;
		// The first picture is often black. A video that cannot move to another one shows it anyway.
		if (seconds && video.seekable.length) {
			const there = event(video, 'seeked', SEEK_MS).catch(() => undefined);
			video.currentTime = Math.min(1, seconds / 10);
			await there;
		}
		const scale = Math.min(1, LONGEST / Math.max(width, height));
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(width * scale));
		canvas.height = Math.max(1, Math.round(height * scale));
		canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
		const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
		if (!blob) throw new Error('video');
		return { width, height, ...(seconds ? { seconds: Math.max(1, Math.round(seconds)) } : {}), poster: URL.createObjectURL(blob) };
	} finally {
		// The file and its decoder are not kept.
		video.removeAttribute('src');
		video.load();
	}
}

// The files on the manager never change, so each one is looked at once.
const looks = new Map<string, Promise<VideoLook>>();

export function lookOf(id: string): Promise<VideoLook> {
	let look = looks.get(id);
	if (!look) {
		look = lookAt(attachmentUrl(id));
		looks.set(id, look);
		look.catch(() => looks.delete(id));
	}
	return look;
}
