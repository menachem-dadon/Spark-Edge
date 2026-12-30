// What the downloads list shows about a job: a readable name and the time left.
import type { DownloadJob } from '$lib/api/types';

// "Qwen3-30B-A3B-Q4_K_M-00001-of-00002.gguf" -> "Qwen3-30B-A3B-Q4_K_M".
export function downloadName(filename: string): string {
	const base = filename.split(/[\\/]/).pop() ?? filename;
	return base.replace(/\.gguf$/i, '').replace(/-\d{5}-of-\d{5}$/i, '') || base;
}

// "https://huggingface.co/owner/repo/resolve/..." -> the page of the model, where its terms are accepted.
export function modelPageOf(url: string): string | undefined {
	const match = /^https:\/\/huggingface\.co\/([A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+)\/resolve\//.exec(url);
	return match ? `https://huggingface.co/${match[1]}` : undefined;
}

// It takes bytes, checks them, or waits for its turn.
export const working = (job: DownloadJob): boolean => job.status === 'queued' || job.status === 'downloading' || job.status === 'verifying';

export interface TimeLeft {
	unit: 'seconds' | 'minutes' | 'hours';
	count: number;
}

// Only while it downloads and the speed is known. Rounded up, so "about 1 minute" is never a minute too short.
export function timeLeft(job: DownloadJob): TimeLeft | undefined {
	if (job.status !== 'downloading' || !job.bytes_per_second || job.total_bytes <= 0) return undefined;
	const seconds = Math.max(0, job.total_bytes - job.downloaded_bytes) / job.bytes_per_second;
	if (seconds < 60) return { unit: 'seconds', count: Math.max(1, Math.ceil(seconds / 5) * 5) };
	if (seconds < 3600) return { unit: 'minutes', count: Math.ceil(seconds / 60) };
	return { unit: 'hours', count: Math.ceil(seconds / 3600) };
}
