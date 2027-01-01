import { describe, expect, it } from 'vitest';
import type { DraftFile, ModelProfile, SpeculationOptions } from '$lib/api/types';
import { contextLabel, contextOptions, ngramFieldsOf, ngramValue, ngramWrite, specChoiceOf, specChoices, specFiles, specMethodOf, speculativeList, speculativeSave } from '$lib/features/models/profile';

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

describe('the speculative decoding menu (wave UI-8.4)', () => {
	const all = ['draft-simple', 'draft-eagle3', 'draft-mtp', 'draft-dflash', 'draft-dflash2', 'draft-dspark', 'draft-lilicorr', 'ngram-simple', 'ngram-mod'];
	const file = (kind: string, name = kind): DraftFile => ({ path: `C:/m/${name}.gguf`, name, file: `${name}.gguf`, kind, size_bytes: 1 });
	const options = (engine: string[], drafts: DraftFile[], builtin = false): SpeculationOptions => ({ engine_types: engine, mtp_builtin: builtin, drafts });

	it('reads one choice from the methods in use', () => {
		expect(specChoiceOf([])).toBe('off');
		expect(specChoiceOf(['draft-mtp'])).toBe('mtp');
		expect(specChoiceOf(['draft-simple'])).toBe('draft');
		expect(specChoiceOf(['draft-eagle3'])).toBe('eagle3');
		expect(specChoiceOf(['draft-dspark'])).toBe('draft-dspark');
		expect(specChoiceOf(['ngram-mod'])).toBe('ngram');
		expect(specChoiceOf(['ngram-cache'])).toBe('ngram');
		// Several methods together were a choice of older versions: the one with a draft is the main one.
		expect(specChoiceOf(['draft-mtp', 'ngram-simple'])).toBe('mtp');
		expect(specChoiceOf(['ngram-simple', 'draft-eagle3'])).toBe('eagle3');
		expect(specChoiceOf(['ngram-simple', 'ngram-mod'])).toBe('ngram');
		expect(specMethodOf('draft')).toBe('draft-simple');
		expect(specMethodOf('ngram')).toBe('ngram-simple');
		expect(specMethodOf('ngram', ['draft-mtp', 'ngram-mod'])).toBe('ngram-mod');
	});

	it('offers MTP for layers in the model and for a separate MTP file', () => {
		expect(specChoices(options(all, [], true), 'off')).toContain('mtp');
		expect(specChoices(options(all, [file('draft-mtp')]), 'off')).toContain('mtp');
		expect(specChoices(options(all, []), 'off')).not.toContain('mtp');
		// A choice in use stays, so it can be seen and turned off.
		expect(specChoices(options(all, []), 'mtp')).toContain('mtp');
	});

	it('always offers a draft model, also when the library has none that fits', () => {
		expect(specChoices(options(all, [file('draft-simple')]), 'off')).toContain('draft');
		expect(specChoices(options(all, []), 'off')).toContain('draft');
	});

	it('offers EAGLE-3 and the DFlash family only when the engine knows them', () => {
		const known = specChoices(options(all, []), 'off');
		expect(known).toEqual(expect.arrayContaining(['eagle3', 'draft-dflash', 'draft-dflash2', 'draft-dspark', 'draft-lilicorr', 'ngram']));
		const upstream = specChoices(options(['draft-simple', 'draft-mtp', 'ngram-simple'], []), 'off');
		expect(upstream).toEqual(['off', 'draft', 'ngram']);
		// An engine the manager cannot read hides nothing that has a file.
		expect(specChoices(options([], [file('draft-eagle3')]), 'off')).toEqual(['off', 'draft', 'eagle3', 'ngram']);
	});

	it('lists the files a method runs with', () => {
		const drafts = [file('draft-dflash', 'a'), file('draft-dspark', 'b'), file('draft-lilicorr', 'c'), file('draft-eagle3', 'd'), file('draft-mtp', 'e')];
		expect(specFiles('draft-dflash', drafts).map((item) => item.name)).toEqual(['a', 'b', 'c']);
		expect(specFiles('draft-dspark', drafts).map((item) => item.name)).toEqual(['b']);
		expect(specFiles('eagle3', drafts).map((item) => item.name)).toEqual(['d']);
		expect(specFiles('mtp', drafts).map((item) => item.name)).toEqual(['e']);
		expect(specFiles('ngram', drafts)).toEqual([]);
	});
});

describe('n-gram settings', () => {
	it('reads defaults and writes every method with the field', () => {
		expect(ngramValue({ ngram_options: {} }, 'size-n')).toBe(12);
		expect(ngramValue({ ngram_options: { 'ngram-map-k-size-m': 30 } }, 'size-m')).toBe(30);
		expect(ngramWrite({ ngram_options: { other: 1 } }, 'min-hits', 2)).toEqual({ other: 1, 'ngram-simple-min-hits': 2, 'ngram-map-k-min-hits': 2, 'ngram-map-k4v-min-hits': 2 });
		expect(ngramWrite({ ngram_options: {} }, 'n-max', 80)).toEqual({ 'ngram-mod-n-max': 80 });
	});

	it('shows only the values that the method works with', () => {
		expect(ngramFieldsOf('ngram-simple')).toEqual(['size-n', 'size-m', 'min-hits']);
		expect(ngramFieldsOf('ngram-mod')).toEqual(['n-match', 'n-min', 'n-max']);
		expect(ngramFieldsOf('ngram-cache')).toEqual([]);
	});
});
