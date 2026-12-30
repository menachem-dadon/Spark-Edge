// The models that Discover offers before a search: the four of the first-run wizard, and other models in the places of those
// that are installed already. All of it is known here, so nothing is asked from Hugging Face before a download.
import type { LibraryModel } from '$lib/api/types';
import { allPicks, pickFit, pickSpeed, picksFor, type OfferedModel } from '$lib/features/onboarding/picks';

// The weights of the model, as the library counts them: without the per-layer table (PLE) and without the MTP layers.
interface Identity {
	// The name of the model in a file name or a shown name, in lower case and with hyphens.
	match: RegExp;
	params: number;
	active?: number;
	ple?: number;
}

export type Suggestion = OfferedModel & Identity;

export const PLACES = 4;

// The models of the wizard, by the repository that it downloads from.
const wizard: Record<string, Identity> = {
	'LiquidAI/LFM3-1.7B-GGUF': { match: /\blfm-?3-1\.7b\b/, params: 1.73e9 },
	'unsloth/Qwen3.5-4B-GGUF': { match: /\bqwen-?3\.5-4b\b/, params: 4.21e9 },
	'google/gemma-4-E4B-it-qat-q4_0-gguf': { match: /\bgemma-?4-e4b\b/, params: 4.64e9, ple: 2.82e9 },
	'google/gemma-4-E2B-it-qat-q4_0-gguf': { match: /\bgemma-?4-e2b\b/, params: 2.3e9, ple: 2.35e9 },
	'unsloth/Qwen4-35B-A3B-GGUF': { match: /\bqwen-?4-35b-a3b\b/, params: 35.04e9, active: 3.83e9, ple: 20.48e9 }
};

const ofWizard = (pick: OfferedModel): Suggestion => ({ ...pick, ...wizard[pick.repo]! });

// Shown first when a place is free.
const first: Suggestion[] = [
	{
		repo: 'google/gemma-4-26B-A4B-it-qat-q4_0-gguf', name: 'Gemma 4 26B-A4B', file: 'gemma-4-26B_q4_0-it.gguf', bytes: 14_439_363_584,
		projector: { file: 'gemma-4-26B-it-mmproj.gguf', bytes: 1_194_828_160 }, shared: 1.36e9, experts: { bytes: 13.08e9, used: 8, count: 128 },
		match: /\bgemma-?4-26b\b/, params: 25.2e9, active: 3.8e9
	},
	{
		repo: 'google/gemma-4-E2B-it-qat-q4_0-gguf', name: 'Gemma 4 E2B', file: 'gemma-4-E2B_q4_0-it.gguf', bytes: 3_349_516_256,
		projector: { file: 'gemma-4-E2B-it-mmproj.gguf', bytes: 986_833_664 }, shared: 1.42e9,
		...wizard['google/gemma-4-E2B-it-qat-q4_0-gguf']!
	},
	{
		repo: 'unsloth/Qwen3.5-9B-GGUF', name: 'Qwen3.5 9B', file: 'Qwen3.5-9B-Q4_K_M.gguf', bytes: 5_680_522_464,
		projector: { file: 'mmproj-F16.gguf', bytes: 918_166_080 }, shared: 5.66e9,
		match: /\bqwen-?3\.5-9b\b/, params: 8.95e9
	},
	{
		// Half of its layers run three times for each token, so a token reads twice the experts that the model uses in one pass.
		repo: 'ggml-org/Inkling-2-Mini-GGUF', name: 'Inkling 2 Mini 26B-A4B', file: 'Inkling-2-Mini-IQ4_NL.gguf', bytes: 17_627_940_768,
		projector: { file: 'mmproj-Inkling-2-Mini-Q8_0.gguf', bytes: 345_910_944 }, shared: 1.7e9, experts: { bytes: 16.4e9, used: 16, count: 128 },
		match: /\binkling-?2-mini\b/, params: 26.2e9, active: 3.4e9
	}
];

// Shown when there is still a free place.
const second: Suggestion[] = [
	{
		repo: 'inclusionAI/Ling-3.0-tiny-GGUF', name: 'Ling 3.0 Tiny', file: 'Ling-3.0-tiny-Q4_K_M.gguf', bytes: 4_823_894_944,
		shared: 0.58e9, experts: { bytes: 4.24e9, used: 8, count: 128 }, match: /\bling-?3(\.0)?-tiny\b/, params: 7.89e9, active: 1.38e9
	},
	{
		// The library calls it "MiniCPM5 2.6B", by the name inside the file.
		repo: 'openbmb/MiniCPM5-2B-GGUF', name: 'MiniCPM5 2B', file: 'MiniCPM5-2B-Q4_K_M.gguf', bytes: 1_561_318_368,
		shared: 1.55e9, match: /\bminicpm-?5-2(\.6)?b\b/, params: 2.52e9
	},
	{
		repo: 'openbmb/MiniCPM5-15B-A2.5B-GGUF', name: 'MiniCPM5 15B-A2.5B', file: 'MiniCPM5-15B-A2.5B-Q4_K_M.gguf', bytes: 9_115_883_936,
		shared: 0.9e9, experts: { bytes: 8.2e9, used: 16, count: 160 }, match: /\bminicpm-?5-15b\b/, params: 15.0e9, active: 2.8e9
	},
	{
		repo: 'unsloth/Qwen3.5-2B-GGUF', name: 'Qwen3.5 2B', file: 'Qwen3.5-2B-Q4_K_M.gguf', bytes: 1_280_835_840,
		projector: { file: 'mmproj-F16.gguf', bytes: 668_227_264 }, shared: 1.27e9, match: /\bqwen-?3\.5-2b\b/, params: 1.88e9
	},
	{
		repo: 'unsloth/Qwen3.5-0.8B-GGUF', name: 'Qwen3.5 0.8B', file: 'Qwen3.5-0.8B-Q4_K_M.gguf', bytes: 532_517_120,
		projector: { file: 'mmproj-F16.gguf', bytes: 204_987_232 }, shared: 0.53e9, match: /\bqwen-?3\.5-0\.8b\b/, params: 0.75e9
	}
];

const simple = (text: string) => text.toLowerCase().replace(/[\s_]+/g, '-');

// Installed from any repository and with any quantization. The count of the weights leaves out a small test copy with the same name.
export function installed(suggestion: Suggestion, library: readonly LibraryModel[]): boolean {
	return library.some((model) => {
		if (model.draft_only || (!model.available && !model.folder_missing)) return false;
		const names = [model.display_name, model.auto_name ?? '', model.metadata?.name ?? '', model.path.split(/[\\/]/).pop() ?? ''];
		if (!names.some((name) => suggestion.match.test(simple(name)))) return false;
		const params = model.metadata?.params ?? 0;
		return !params || (params > suggestion.params * 0.7 && params < suggestion.params * 1.4);
	});
}

// A fair random order (Fisher-Yates), from the random source of the system.
export function shuffled<T>(items: readonly T[], random: (below: number) => number = randomBelow): T[] {
	const list = [...items];
	for (let last = list.length - 1; last > 0; last--) {
		const other = random(last + 1);
		[list[last], list[other]] = [list[other]!, list[last]!];
	}
	return list;
}

function randomBelow(limit: number): number {
	const range = 2 ** 32 - (2 ** 32 % limit);
	const value = new Uint32Array(1);
	do crypto.getRandomValues(value);
	while (value[0]! >= range);
	return value[0]! % limit;
}

// The order in which free places fill. The caller draws it once, so the cards do not change while the user looks at them.
export function drawOrder(random?: (below: number) => number): Suggestion[] {
	return [...shuffled(first, random), ...shuffled(second, random)];
}

const everyModel = (): Suggestion[] => [...allPicks.map(ofWizard), ...first, ...second];

export const knownRepo = (repo: string): Suggestion | undefined => everyModel().find((item) => item.repo === repo);

// A model that is known here, by its name in any repository, so its weights need no guess.
export function knownModel(name: string, params = 0): Suggestion | undefined {
	return everyModel().find((item) => item.match.test(simple(name)) && (!params || (params > item.params * 0.7 && params < item.params * 1.4)));
}

// What to offer: models that are not installed and that this computer runs at a usable speed. The saved ones have a place of their own.
export function suggestionsFor(order: readonly Suggestion[], library: readonly LibraryModel[], totalMemoryBytes: number, driveBytesPerSecond: number, saved: ReadonlySet<string> = new Set()): Suggestion[] {
	const wizardPicks = picksFor(totalMemoryBytes).map(ofWizard);
	const result: Suggestion[] = [];
	for (const item of [...wizardPicks, ...order]) {
		if (result.length === PLACES) break;
		if (result.some((other) => other.repo === item.repo) || saved.has(item.repo) || installed(item, library)) continue;
		if (pickFit(item, totalMemoryBytes, driveBytesPerSecond) === 'none' || pickSpeed(item, totalMemoryBytes, driveBytesPerSecond) < 1) continue;
		result.push(item);
	}
	return result;
}
