// The four models that the first-run wizard offers, and which of them it recommends for the memory of this computer.
// Each one names its exact file. The sizes are those of the files on Hugging Face, for the time before the catalog answers.
import type { Catalog, CatalogFile, Hardware } from '$lib/api/types';
import { recommendedFile, sizeFit, usableMemory, type Fit } from '$lib/features/models/model-info';

export type PickId = 'lfm3' | 'qwen35' | 'gemma4' | 'qwen4';
// "streaming": for running a model larger than memory with expert streaming. "regular": for a model that is whole in memory.
export type Recommendation = 'best' | 'streaming' | 'regular';

// A model that the app offers to download, before anyone asked Hugging Face about it.
export interface OfferedModel {
	repo: string;
	name: string;
	file: string;
	bytes: number;
	// The part that reads images. It always downloads with the model; the user can choose later not to load it.
	projector?: { file: string; bytes: number };
	// The weights that every token reads.
	shared: number;
	// A mixture of experts: each token reads only "used" of the "count" experts.
	experts?: { bytes: number; used: number; count: number };
	// A lookup table that stays on the drive: a token reads almost nothing from it.
	streamed?: number;
}

export interface ModelPick extends OfferedModel {
	id: PickId;
	recommended?: Recommendation;
}

const GB = 1024 ** 3;

const lfm3: ModelPick = { id: 'lfm3', repo: 'LiquidAI/LFM3-1.7B-GGUF', name: 'LFM3 1.7B', file: 'LFM3-1.7B-Q4_K_M.gguf', bytes: 1_099_627_808, shared: 1.09e9 };
const qwen35: ModelPick = {
	id: 'qwen35', repo: 'unsloth/Qwen3.5-4B-GGUF', name: 'Qwen3.5 4B', file: 'Qwen3.5-4B-Q4_K_M.gguf', bytes: 2_740_937_888,
	projector: { file: 'mmproj-F16.gguf', bytes: 672_423_616 }, shared: 2.72e9
};
// The Gemma 4 files hold a large table of word values for each layer. A token reads one row of it, so it does not slow the writing.
const gemma4e4b: ModelPick = {
	id: 'gemma4', repo: 'google/gemma-4-E4B-it-qat-q4_0-gguf', name: 'Gemma 4 E4B', file: 'gemma-4-E4B_q4_0-it.gguf', bytes: 5_154_941_280,
	projector: { file: 'gemma-4-E4B-it-mmproj.gguf', bytes: 991_552_256 }, shared: 2.84e9
};
const gemma4e2b: ModelPick = {
	id: 'gemma4', repo: 'google/gemma-4-E2B-it-qat-q4_0-gguf', name: 'Gemma 4 E2B', file: 'gemma-4-E2B_q4_0-it.gguf', bytes: 3_349_516_256,
	projector: { file: 'gemma-4-E2B-it-mmproj.gguf', bytes: 986_833_664 }, shared: 1.42e9
};
const qwen4: ModelPick = {
	id: 'qwen4', repo: 'unsloth/Qwen4-35B-A3B-GGUF', name: 'Qwen4 35B-A3B', file: 'UD-IQ4_NL/Qwen4-35B-A3B-UD-IQ4_NL-00001-of-00002.gguf', bytes: 33_102_024_992,
	projector: { file: 'mmproj-F16.gguf', bytes: 899_283_200 }, shared: 2.48e9, experts: { bytes: 18.81e9, used: 8, count: 256 }, streamed: 11.52e9
};

export type MemoryClass = 4 | 6 | 8 | 16 | 32;

// Windows reports a little less than the memory that is installed (15.7GB of 16GB), so each class starts lower. 6 is everything between 4GB and 8GB.
export function memoryClass(totalMemoryBytes: number): MemoryClass {
	const memory = totalMemoryBytes / GB;
	return memory >= 27 ? 32 : memory >= 13 ? 16 : memory >= 6.5 ? 8 : memory > 4.5 ? 6 : 4;
}

const RECOMMENDED: Record<MemoryClass, Partial<Record<PickId, Recommendation>>> = {
	32: { qwen4: 'best' },
	16: { qwen4: 'streaming', gemma4: 'regular' },
	8: { qwen35: 'best' },
	6: { gemma4: 'best' },
	4: { lfm3: 'best' }
};

// Always four models, from the smallest to the largest.
export function picksFor(totalMemoryBytes: number): ModelPick[] {
	const size = memoryClass(totalMemoryBytes);
	return [lfm3, qwen35, size < 8 ? gemma4e2b : gemma4e4b, qwen4].map((pick) => ({ ...pick, recommended: RECOMMENDED[size][pick.id] }));
}

// The files to download: the ones that the pick names. When the repository replaced them, the best file of the same repository.
export function pickFiles(pick: OfferedModel, catalog: Catalog, totalMemoryBytes: number): { model: CatalogFile | undefined; projector: Catalog['projectors'][number] | undefined } {
	return {
		model: catalog.files.find((file) => file.name === pick.file) ?? recommendedFile(catalog.files, Boolean(pick.experts), totalMemoryBytes),
		projector: pick.projector ? (catalog.projectors.find((file) => file.name === pick.projector?.file) ?? catalog.projectors.find((file) => /f16/i.test(file.name)) ?? catalog.projectors[0]) : undefined
	};
}

// Everything that downloads: the model and the part that reads images.
export function downloadBytes(pick: OfferedModel, catalog: Catalog | null | undefined, totalMemoryBytes: number): number {
	const files = catalog ? pickFiles(pick, catalog, totalMemoryBytes) : undefined;
	return (files?.model?.size_bytes ?? pick.bytes) + (files?.projector?.size_bytes ?? pick.projector?.bytes ?? 0);
}

// The fit in memory, without the table that stays on the drive.
export function pickFit(pick: OfferedModel, totalMemoryBytes: number): Fit {
	return sizeFit(pick.bytes + (pick.projector?.bytes ?? 0) - (pick.streamed ?? 0), Boolean(pick.experts), totalMemoryBytes);
}

// Bytes per second that a PC processor goes through while it writes, measured with these models on a laptop with two memory channels.
// A mixture of experts does more work for each byte. A faster computer writes faster; Activity shows the real speed later.
const DENSE_READ = 14e9;
const EXPERTS_READ = 10e9;
const DRIVE_READ: Record<Hardware['drive']['kind'], number> = { nvme: 2000 * 1024 ** 2, ssd: 450 * 1024 ** 2, hdd: 120 * 1024 ** 2, unknown: 400 * 1024 ** 2 };

export function driveRead(hardware: Hardware | null): number {
	if (!hardware) return DRIVE_READ.unknown;
	return hardware.drive.speed?.bytes_per_second || DRIVE_READ[hardware.drive.kind];
}

// A cautious estimate of the writing speed (tokens per second), before the model is downloaded. Each token reads the shared
// weights and only the experts that work on it: from memory, and the experts that are not in the cache from the drive.
export function pickSpeed(pick: OfferedModel, totalMemoryBytes: number, driveBytesPerSecond: number): number {
	const experts = pick.experts;
	const active = experts ? (experts.bytes * experts.used) / experts.count : 0;
	let fromDrive = Math.max(0, pick.shared - usableMemory(totalMemoryBytes));
	if (experts) {
		// About half of the memory is left for the weights. The same experts work again and again, so a small cache already finds most of them.
		const cache = Math.min(experts.bytes, Math.max(0, totalMemoryBytes * 0.5 - pick.shared));
		fromDrive += active * (1 - (cache / experts.bytes) ** 0.2);
	}
	return 1 / ((pick.shared + active) / (experts ? EXPERTS_READ : DENSE_READ) + fromDrive / Math.max(1, driveBytesPerSecond));
}

// Free space of the drive that the models download to, or undefined when it is not the drive that was checked.
export function downloadSpace(hardware: Hardware | null, directory: string | undefined): number | undefined {
	if (!hardware?.drive.root || !directory) return undefined;
	return directory.slice(0, 2).toLowerCase() === hardware.drive.root.slice(0, 2).toLowerCase() ? hardware.drive.free_bytes : undefined;
}

// The card that is chosen first: a recommended model that has room on the drive and writes at a usable speed.
// Without one, the largest other model that has room.
export function defaultPick(picks: readonly ModelPick[], totalMemoryBytes: number, driveBytesPerSecond: number, freeBytes: number | undefined): PickId {
	const largestFirst = [...picks].reverse();
	const recommended = largestFirst.filter((pick) => pick.recommended);
	const usable = (pick: ModelPick) =>
		(freeBytes === undefined || downloadBytes(pick, undefined, totalMemoryBytes) <= freeBytes) && pickSpeed(pick, totalMemoryBytes, driveBytesPerSecond) >= 1;
	return (recommended.find(usable) ?? largestFirst.find(usable) ?? recommended[0] ?? picks[0]!).id;
}
