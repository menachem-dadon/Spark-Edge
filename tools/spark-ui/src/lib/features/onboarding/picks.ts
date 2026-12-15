// The three models the first-run wizard offers (12.7): fast, balanced and the smartest that this computer can run.
// Real Hugging Face repositories with GGUF files. The size before the catalog answers is an estimate of the 4-bit file.
import type { Hardware } from '$lib/api/types';
import { sizeFit, usableMemory, type Fit } from '$lib/features/models/model-info';

export type PickTier = 'fast' | 'balanced' | 'smart';

export interface ModelPick {
	tier: PickTier;
	repo: string;
	name: string;
	moe: boolean;
	vision: boolean;
	bytes: number;
	// The share of the weights that each word (token) reads: 1 for a dense model, the active experts for a mixture of experts.
	active: number;
}

const GB = 1024 ** 3;

const qwenSmall: Omit<ModelPick, 'tier'> = { repo: 'unsloth/Qwen3-1.7B-GGUF', name: 'Qwen3 1.7B', moe: false, vision: false, bytes: 1.1 * GB, active: 1 };
const qwen4b: Omit<ModelPick, 'tier'> = { repo: 'unsloth/Qwen3-4B-Instruct-2507-GGUF', name: 'Qwen3 4B', moe: false, vision: false, bytes: 2.5 * GB, active: 1 };
const gemma12b: Omit<ModelPick, 'tier'> = { repo: 'unsloth/gemma-3-12b-it-GGUF', name: 'Gemma 3 12B', moe: false, vision: true, bytes: 7.3 * GB, active: 1 };
// 3.3B of 30.5B parameters are active for each word.
const qwen30b: Omit<ModelPick, 'tier'> = { repo: 'unsloth/Qwen3-30B-A3B-Instruct-2507-GGUF', name: 'Qwen3 30B A3B', moe: true, vision: false, bytes: 18.6 * GB, active: 0.108 };
// 5.1B of 117B parameters are active for each word.
const gptOss120b: Omit<ModelPick, 'tier'> = { repo: 'unsloth/gpt-oss-120b-GGUF', name: 'gpt-oss 120B', moe: true, vision: false, bytes: 63 * GB, active: 0.044 };

// The offer grows with the memory: a computer with more memory gets larger models in each tier.
export function picksFor(totalMemoryBytes: number): ModelPick[] {
	const memory = totalMemoryBytes / GB;
	const [fast, balanced, smart] = memory < 12 ? [qwenSmall, qwen4b, qwen30b] : memory < 28 ? [qwen4b, gemma12b, qwen30b] : [qwen4b, qwen30b, gptOss120b];
	return [
		{ tier: 'fast', ...fast! },
		{ tier: 'balanced', ...balanced! },
		{ tier: 'smart', ...smart! }
	];
}

export function pickFit(pick: ModelPick, totalMemoryBytes: number): Fit {
	return sizeFit(pick.bytes, pick.moe, totalMemoryBytes);
}

// A cautious estimate of the writing speed (tokens per second), before the model is downloaded. Writing reads the
// weights of each word once: from memory when the model fits, and partly from the drive when it is larger.
// The values are averages of a PC that runs the model on its processor. Activity shows the real speed later.
const MEMORY_READ = 30 * GB;
const DRIVE_READ: Record<Hardware['drive']['kind'], number> = { nvme: 2000 * 1024 ** 2, ssd: 450 * 1024 ** 2, hdd: 120 * 1024 ** 2, unknown: 400 * 1024 ** 2 };
// The share of the active experts that is not in memory, when a mixture of experts is larger than memory.
const DRIVE_MISS = 0.5;

export function driveRead(hardware: Hardware | null): number {
	if (!hardware) return DRIVE_READ.unknown;
	return hardware.drive.speed?.bytes_per_second || DRIVE_READ[hardware.drive.kind];
}

export function pickSpeed(pick: ModelPick, bytes: number, totalMemoryBytes: number, driveBytesPerSecond: number): number {
	const perWord = bytes * pick.active;
	const fit = sizeFit(bytes, pick.moe, totalMemoryBytes);
	if (fit === 'ok' || fit === 'tight' || totalMemoryBytes <= 0) return MEMORY_READ / perWord;
	const fromDrive = pick.moe ? perWord * DRIVE_MISS : Math.max(0, bytes - usableMemory(totalMemoryBytes));
	return 1 / (perWord / MEMORY_READ + fromDrive / Math.max(1, driveBytesPerSecond));
}

// The first choice: the smartest model that runs at a usable speed, else the balanced one.
export function defaultPick(picks: readonly ModelPick[], totalMemoryBytes: number): PickTier {
	const smart = picks.find((pick) => pick.tier === 'smart');
	return smart && pickFit(smart, totalMemoryBytes) !== 'slow' ? 'smart' : 'balanced';
}
