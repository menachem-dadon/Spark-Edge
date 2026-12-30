// How a model fits this computer: one calculation for the library, the model page, the model menu of the chat, Discover, the agent
// window and the first-run wizard, so they never say different things about the same model.
import type { LibraryModel, ModelMetrics } from '$lib/api/types';

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

// ok: all of it is in memory, and there is room for more. tight: all of it is in memory, with almost no room left. ssd: a part of its
// experts is read from the SSD while it writes. none: this computer is too small or too slow for it.
export type Fit = 'ok' | 'tight' | 'ssd' | 'none';

// Why it does not fit: all of it has to be in memory, or at least the part that every word needs, or a word takes over a second.
export type FitProblem = 'memory' | 'fixed' | 'slow';

export interface FitView {
	fit: Fit;
	why?: FitProblem;
	// The memory that models can use on this computer, and what this model takes of it with a conversation in it.
	usableBytes: number;
	memoryBytes: number;
	// What has no room in memory, and no other place.
	missingBytes: number;
	// What is read from the SSD when it is needed, and what the graphics card keeps of it.
	driveBytes: number;
	vramBytes: number;
	// The part of the model that is in memory, from 0 to 1.
	share: number;
}

// The memory that models can use: about three quarters of the computer, the rest stays for Windows and other programs.
export function usableMemory(totalBytes: number): number {
	return Math.max(0, totalBytes * 0.75);
}

export function isMoe(model: LibraryModel): boolean {
	const meta = model.metadata ?? {};
	return (meta.expert_count ?? 0) > 1 || (meta.expert_bytes ?? 0) > 0;
}

// Bytes per second that a PC processor goes through while it writes, measured on a laptop with two memory channels. A mixture of
// experts does more work for each byte. A faster computer writes faster; Activity shows the real speed later.
const DENSE_READ = 14e9;
const EXPERTS_READ = 10e9;
// A drive that nobody measured.
const DRIVE_READ = 400 * MIB;
// Under one token in a second a model is too slow to use.
export const SLOWEST = 1;

export interface Experts {
	bytes: number;
	used: number;
	count: number;
}

// A cautious estimate of the writing speed (tokens per second). Each token reads the shared weights and only the experts that
// work on it: from memory, and the experts that are not in the cache from the drive.
export function writingSpeed(shared: number, experts: Experts | undefined, totalMemoryBytes: number, driveBytesPerSecond: number): number {
	const active = experts ? (experts.bytes * experts.used) / experts.count : 0;
	let fromDrive = Math.max(0, shared - usableMemory(totalMemoryBytes));
	if (experts) {
		// About half of the memory is left for the weights. The same experts work again and again, so a small cache already finds most of them.
		const cache = Math.min(experts.bytes, Math.max(0, totalMemoryBytes * 0.5 - shared));
		fromDrive += active * (1 - (cache / experts.bytes) ** 0.2);
	}
	return 1 / ((shared + active) / (experts ? EXPERTS_READ : DENSE_READ) + fromDrive / Math.max(1, driveBytesPerSecond));
}

// What a model asks for, in bytes.
export interface Weights {
	// The file, without the part that reads images.
	size: number;
	// What every word needs, always in memory.
	resident: number;
	// The experts, and the smallest part of them that has to be in memory. 0 for a dense model.
	experts: number;
	leastExperts: number;
	// A conversation of 8,000 tokens and the work memory of the engine.
	work: number;
	// A table in the resident part whose rows are read one by one, so Windows can take its memory back.
	table: number;
	// Tokens per second, when it was measured or can be estimated.
	speed?: number;
}

// The conversation and the work memory of a model that the manager did not look at yet.
export const workGuess = (resident: number) => GIB + resident * 0.05;

// Twice the experts that one word reads, so what is in memory changes slowly. The same rule as in the manager.
export function leastExperts(bytes: number, used = 0, count = 0): number {
	return Math.min(bytes, Math.max(512 * MIB, used > 0 && count > 0 ? (2 * bytes * used) / count : bytes / 16));
}

export function judge(weights: Weights, totalMemoryBytes: number): FitView {
	const usable = usableMemory(totalMemoryBytes);
	const { size, resident, experts, work, speed } = weights;
	const whole = resident + work + experts;
	const view: FitView = { fit: 'ok', usableBytes: usable, memoryBytes: whole, missingBytes: 0, driveBytes: 0, vramBytes: 0, share: 1 };
	// The memory of the computer is not known yet.
	if (usable <= 0) return view;
	// All of it fits: a dense model, and a small mixture of experts too.
	if (whole <= usable) return { ...view, fit: whole <= usable * 0.8 ? 'ok' : 'tight' };
	if (experts <= 0) {
		// What was measured on this computer says more than the estimate.
		if (whole - weights.table <= usable || (speed ?? 0) >= SLOWEST) return { ...view, fit: 'tight', memoryBytes: usable };
		return { ...view, fit: 'none', why: 'memory', memoryBytes: usable, missingBytes: whole - usable };
	}
	const least = resident + work + weights.leastExperts;
	if (least > usable) return { ...view, fit: 'none', why: 'fixed', memoryBytes: usable, missingBytes: least - usable };
	const parts = divided(size, resident + weights.leastExperts);
	return speed !== undefined && speed < SLOWEST ? { ...view, ...parts, fit: 'none', why: 'slow', memoryBytes: least } : { ...view, ...parts, fit: 'ssd', memoryBytes: least };
}

function divided(size: number, held: number, vramBytes = 0): Pick<FitView, 'driveBytes' | 'vramBytes' | 'share'> {
	const inMemory = Math.min(size, held);
	const vram = Math.min(Math.max(0, vramBytes), size - inMemory);
	return { driveBytes: size - inMemory - vram, vramBytes: vram, share: size > 0 ? inMemory / size : 1 };
}

// The fit of a file before it is downloaded, when only its size is known. Far beyond memory, most words of a mixture of experts wait
// for the drive. extra: the bytes of the files that come with it, such as the part that reads images.
export function sizeView(sizeBytes: number, moe: boolean, totalMemoryBytes: number, speed?: number, extra = 0): FitView {
	const resident = (moe ? sizeBytes * 0.1 : sizeBytes) + extra;
	const experts = moe ? sizeBytes * 0.9 : 0;
	const rate = moe ? (speed ?? (sizeBytes > usableMemory(totalMemoryBytes) * 4 ? 0 : undefined)) : undefined;
	return judge({ size: sizeBytes + extra, resident, experts, leastExperts: leastExperts(experts), work: workGuess(resident), table: 0, speed: rate }, totalMemoryBytes);
}

export const sizeFit = (sizeBytes: number, moe: boolean, totalMemoryBytes: number): Fit => sizeView(sizeBytes, moe, totalMemoryBytes).fit;

// The writing speed of such a file. Of a mixture of experts it needs the number of all weights and of the ones that a word uses. In a
// usual one, one expert of sixteen works on a word.
export function sizeSpeed(sizeBytes: number, moe: boolean, params: number, active: number, totalMemoryBytes: number, driveBytesPerSecond: number): number | undefined {
	if (!moe) return writingSpeed(sizeBytes, undefined, totalMemoryBytes, driveBytesPerSecond);
	if (active <= 0 || params <= active) return undefined;
	const shared = sizeBytes * Math.max(0.02, (active / params - 1 / 16) / (15 / 16));
	return writingSpeed(shared, { bytes: sizeBytes - shared, used: 1, count: 16 }, totalMemoryBytes, driveBytesPerSecond);
}

// What the manager found about the model, or what its file says.
function weightsOf(model: LibraryModel): Weights {
	const size = Math.max(0, model.size_bytes);
	const need = model.need;
	if (need) return { size, resident: need.resident_bytes, experts: need.expert_bytes, leastExperts: need.cache_bytes, work: need.context_bytes + need.work_bytes, table: need.table_bytes };
	const meta = model.metadata ?? {};
	const experts = isMoe(model) ? (meta.expert_bytes ?? size - (meta.resident_bytes ?? size * 0.1)) : 0;
	const resident = meta.resident_bytes ?? Math.max(0, size - experts - (meta.streamed_bytes ?? 0));
	return { size, resident, experts, leastExperts: leastExperts(experts, meta.expert_used_count ?? 0, meta.expert_count ?? 0), work: workGuess(resident), table: 0 };
}

// What is known while the model is loaded: its numbers, and the part of the graphics card.
export interface Loaded {
	metrics?: ModelMetrics;
	vramBytes?: number;
}

// The fit of a model of the library. While it is loaded, the numbers are what it really takes.
export function libraryFit(model: LibraryModel, totalMemoryBytes: number, loaded?: Loaded): FitView {
	const weights = weightsOf(model);
	const meta = model.metadata ?? {};
	const used = meta.expert_used_count ?? 0;
	const count = meta.expert_count ?? 0;
	// A model that writes well now fits, also before its first long answer is counted.
	const live = loaded?.metrics?.tokens_per_second ?? 0;
	const measured = model.speed && model.speed.samples > 0 && model.speed.tokens_per_second > 0 ? model.speed.tokens_per_second : live >= SLOWEST ? live : undefined;
	const estimate = weights.experts > 0 && used > 0 && count > 0 ? writingSpeed(weights.resident, { bytes: weights.experts, used, count }, totalMemoryBytes, model.need?.drive_bytes_per_second || DRIVE_READ) : undefined;
	const view = judge({ ...weights, speed: measured ?? estimate }, totalMemoryBytes);
	const vram = loaded?.vramBytes ?? 0;
	const paging = loaded?.metrics?.paging;
	if (paging?.enabled) {
		const parts = divided(weights.size, weights.resident + paging.cache_committed_bytes, vram);
		// A small mixture of experts reads from the SSD too, when other programs left it too little memory.
		if (parts.driveBytes + parts.vramBytes > 0) return { ...view, ...parts, fit: view.fit === 'none' ? 'none' : 'ssd', memoryBytes: paging.process_rss_bytes || weights.resident + weights.work + paging.cache_committed_bytes };
		return view;
	}
	if (view.driveBytes <= 0) return view;
	// What it held when it was loaded last.
	const last = model.memory;
	return last ? { ...view, ...divided(weights.size, weights.resident + last.cache_bytes, vram), memoryBytes: last.bytes } : { ...view, ...divided(weights.size, weights.resident + weights.leastExperts, vram) };
}

export interface Division {
	memory: number;
	card: number;
	drive: number;
}

// How the model is divided, in whole percent that add up to 100. A part that exists is never 0%.
export function division(view: Pick<FitView, 'share' | 'driveBytes' | 'vramBytes'>): Division {
	const rest = view.driveBytes + view.vramBytes;
	if (rest <= 0) return { memory: 100, card: 0, drive: 0 };
	const memory = Math.min(99, Math.max(1, Math.round(view.share * 100)));
	const card = view.vramBytes > 0 ? Math.min(100 - memory, Math.max(1, Math.round(((100 - memory) * view.vramBytes) / rest))) : 0;
	return { memory, card, drive: 100 - memory - card };
}
