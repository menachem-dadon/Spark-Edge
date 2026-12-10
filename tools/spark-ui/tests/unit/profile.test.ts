import { describe, expect, it } from 'vitest';
import type { ModelProfile } from '$lib/api/types';
import { contextLabel, contextOptions, ngramValue, ngramWrite, profileChanges, speculativeList, speculativeSave } from '$lib/features/models/profile';

describe('context length', () => {
	it('writes sizes in K', () => {
		expect(contextLabel(32768)).toBe('32K');
		expect(contextLabel(131072)).toBe('128K');
		expect(contextLabel(1048576)).toBe('1M');
		expect(contextLabel(500)).toBe('500');
	});

	it('offers sizes up to the trained length and keeps the saved one', () => {
		expect(contextOptions(32768, 0)).toEqual([4096, 8192, 16384, 32768]);
		expect(contextOptions(32768, 20000)).toEqual([4096, 8192, 16384, 20000, 32768]);
		expect(contextOptions(0, 0).at(-1)).toBe(262144);
	});
});

describe('speculative decoding', () => {
	it('reads MTP alone from the simple switch', () => {
		expect(speculativeList({ speculative_types: '', mtp_enabled: true })).toEqual(['draft-mtp']);
		expect(speculativeList({ speculative_types: '', mtp_enabled: false })).toEqual([]);
		expect(speculativeList({ speculative_types: 'none', mtp_enabled: true })).toEqual([]);
		expect(speculativeList({ speculative_types: 'draft-mtp,ngram-mod', mtp_enabled: true })).toEqual(['draft-mtp', 'ngram-mod']);
	});

	it('saves MTP alone in the simple form', () => {
		expect(speculativeSave([])).toEqual({ speculative_types: '', mtp_enabled: false });
		expect(speculativeSave(['draft-mtp'])).toEqual({ speculative_types: '', mtp_enabled: true });
		expect(speculativeSave(['ngram-mod', 'draft-mtp', 'ngram-mod'])).toEqual({ speculative_types: 'ngram-mod,draft-mtp', mtp_enabled: true });
		expect(speculativeSave(['ngram-cache'])).toEqual({ speculative_types: 'ngram-cache', mtp_enabled: false });
	});
});

describe('n-gram settings', () => {
	it('reads defaults and writes every method with the field', () => {
		expect(ngramValue({ ngram_options: {} }, 'size-n')).toBe(12);
		expect(ngramValue({ ngram_options: { 'ngram-map-k-size-m': 30 } }, 'size-m')).toBe(30);
		expect(ngramWrite({ ngram_options: { other: 1 } }, 'min-hits', 2)).toEqual({ other: 1, 'ngram-simple-min-hits': 2, 'ngram-map-k-min-hits': 2, 'ngram-map-k4v-min-hits': 2 });
		expect(ngramWrite({ ngram_options: {} }, 'n-max', 80)).toEqual({ 'ngram-mod-n-max': 80 });
	});
});

describe('profile changes', () => {
	it('lists only the fields that differ', () => {
		const base = { ctx_size: 8192, vision: true, ngram_options: { a: 1 } } as unknown as ModelProfile;
		const next = { ctx_size: 16384, vision: true, ngram_options: { a: 2 } } as unknown as ModelProfile;
		expect(profileChanges(base, next)).toEqual({ ctx_size: 16384, ngram_options: { a: 2 } });
	});
});
