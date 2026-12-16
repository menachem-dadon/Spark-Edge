// How the model page reads and writes the parts of a model profile that are not one plain value.
import type { DraftFile, ModelProfile, SpeculationOptions } from '$lib/api/types';

const CONTEXT_SIZES = [4096, 8192, 16384, 32768, 65536, 131072, 262144];

// "32K", "128K", "1M".
export function contextLabel(tokens: number): string {
	if (tokens >= 1048576 && tokens % 1048576 === 0) return `${tokens / 1048576}M`;
	return tokens >= 1024 ? `${Math.round(tokens / 1024)}K` : String(tokens);
}

// The sizes up to what the model was trained for, and the saved size when it is not one of them.
export function contextOptions(trained: number, current: number): number[] {
	const limit = trained > 0 ? trained : CONTEXT_SIZES[CONTEXT_SIZES.length - 1] ?? 262144;
	const sizes = CONTEXT_SIZES.filter((size) => size <= limit);
	if (current > 0 && !sizes.includes(current)) sizes.push(current);
	return sizes.sort((a, b) => a - b);
}

export const draftMethods = ['draft-mtp', 'draft-simple', 'draft-eagle3', 'draft-dflash', 'draft-dflash2', 'draft-dspark', 'draft-lilicorr'] as const;
export const ngramMethods = ['ngram-simple', 'ngram-map-k', 'ngram-map-k4v', 'ngram-mod', 'ngram-cache'] as const;

// The methods in use. An empty list in the profile means MTP alone when it is on, or none.
export function speculativeList(profile: Pick<ModelProfile, 'speculative_types' | 'mtp_enabled'>): string[] {
	const list = profile.speculative_types
		.split(',')
		.map((item) => item.trim())
		.filter((item) => item && item !== 'none');
	if (list.length === 0 && profile.speculative_types.trim() === '' && profile.mtp_enabled) return ['draft-mtp'];
	return list;
}

// MTP alone keeps the simple form (mtp_enabled), so older Spark Edge versions read it too.
export function speculativeSave(methods: readonly string[]): Pick<ModelProfile, 'speculative_types' | 'mtp_enabled'> {
	const unique = [...new Set(methods)];
	if (unique.length === 0) return { speculative_types: '', mtp_enabled: false };
	if (unique.length === 1 && unique[0] === 'draft-mtp') return { speculative_types: '', mtp_enabled: true };
	return { speculative_types: unique.join(','), mtp_enabled: unique.includes('draft-mtp') };
}

// The one choice of the speculative decoding menu. A draft method needs a file (or MTP layers in the model); n-gram
// guesses from the text itself. "combined" is several methods at once, set at the developer level.
export type SpecChoice = 'off' | 'mtp' | 'draft' | 'eagle3' | 'draft-dflash' | 'draft-dflash2' | 'draft-dspark' | 'draft-lilicorr' | 'ngram' | 'combined';

const CHOICE_METHOD: Partial<Record<SpecChoice, string>> = { mtp: 'draft-mtp', draft: 'draft-simple', eagle3: 'draft-eagle3', 'draft-dflash': 'draft-dflash', 'draft-dflash2': 'draft-dflash2', 'draft-dspark': 'draft-dspark', 'draft-lilicorr': 'draft-lilicorr' };
const DFLASH_FAMILY = ['draft-dflash', 'draft-dflash2', 'draft-dspark', 'draft-lilicorr'];

// The engine type a choice saves; n-gram saves the n-gram type that was chosen.
export function specMethodOf(choice: SpecChoice): string | undefined {
	return CHOICE_METHOD[choice];
}

export function specChoiceOf(methods: readonly string[]): SpecChoice {
	if (methods.length === 0) return 'off';
	if (methods.length > 1) return 'combined';
	const method = methods[0]!;
	if (method.startsWith('ngram-')) return 'ngram';
	const choice = (Object.keys(CHOICE_METHOD) as SpecChoice[]).find((key) => CHOICE_METHOD[key] === method);
	return choice ?? 'combined';
}

// The files a choice can run with: draft-dflash runs every DFlash family file, the other types need their own kind.
export function specFiles(choice: SpecChoice, drafts: readonly DraftFile[]): DraftFile[] {
	const method = CHOICE_METHOD[choice];
	if (!method) return [];
	if (method === 'draft-dflash') return drafts.filter((file) => DFLASH_FAMILY.includes(file.kind));
	return drafts.filter((file) => file.kind === method);
}

// The choices the menu shows. A choice that is in use is always there, so it can be seen and turned off.
// A file choice shows when the engine knows the type and a file fits, or when the engine knows it and the choice
// can take a file from the computer (EAGLE-3 and the DFlash family, which come as separate files).
export function specChoices(options: SpeculationOptions | undefined, current: SpecChoice): SpecChoice[] {
	const engine = options?.engine_types ?? [];
	const knows = (method: string) => engine.length === 0 || engine.includes(method);
	const drafts = options?.drafts ?? [];
	const list: SpecChoice[] = ['off'];
	const add = (choice: SpecChoice, available: boolean) => {
		if (available || choice === current) list.push(choice);
	};
	add('mtp', knows('draft-mtp') && (Boolean(options?.mtp_builtin) || specFiles('mtp', drafts).length > 0));
	add('draft', knows('draft-simple') && specFiles('draft', drafts).length > 0);
	add('eagle3', engine.includes('draft-eagle3') || specFiles('eagle3', drafts).length > 0);
	for (const choice of ['draft-dflash', 'draft-dflash2', 'draft-dspark', 'draft-lilicorr'] as const) add(choice, engine.includes(choice) || specFiles(choice, drafts).length > 0);
	add('ngram', engine.length === 0 || ngramMethods.some((method) => engine.includes(method)));
	if (current === 'combined') list.push('combined');
	return list;
}

export type NgramField = 'size-n' | 'size-m' | 'min-hits' | 'n-match' | 'n-min' | 'n-max';

const NGRAM_DEFAULTS: Record<NgramField, number> = { 'size-n': 12, 'size-m': 48, 'min-hits': 1, 'n-match': 24, 'n-min': 48, 'n-max': 64 };

// The page shows one value per field; the engine has one per method, so a change goes to every method that has the field.
function ngramKeys(field: NgramField): string[] {
	if (field === 'n-match' || field === 'n-min' || field === 'n-max') return [`ngram-mod-${field}`];
	return ['ngram-simple', 'ngram-map-k', 'ngram-map-k4v'].map((method) => `${method}-${field}`);
}

export function ngramValue(profile: Pick<ModelProfile, 'ngram_options'>, field: NgramField): number {
	for (const key of ngramKeys(field)) {
		const value = profile.ngram_options[key];
		if (typeof value === 'number') return value;
	}
	return NGRAM_DEFAULTS[field];
}

export function ngramWrite(profile: Pick<ModelProfile, 'ngram_options'>, field: NgramField, value: number): Record<string, number> {
	const next = { ...profile.ngram_options };
	for (const key of ngramKeys(field)) next[key] = value;
	return next;
}

// The fields that differ between two profiles, to put back the settings the loaded model runs with.
export function profileChanges(from: ModelProfile, to: ModelProfile): Partial<ModelProfile> {
	const changes: Record<string, unknown> = {};
	for (const key of Object.keys(to) as (keyof ModelProfile)[]) {
		if (JSON.stringify(from[key]) !== JSON.stringify(to[key])) changes[key] = to[key];
	}
	return changes as Partial<ModelProfile>;
}
