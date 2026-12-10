// How the model page reads and writes the parts of a model profile that are not one plain value.
import type { ModelProfile } from '$lib/api/types';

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
