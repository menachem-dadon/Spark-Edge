import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Catalog, LibraryModel } from '$lib/api/types';
import { arrived, daysSince, judged, modelKey, MOST_SAVED, offerOfCatalog, offerOfSearch, offerOfSuggestion, orderSaved, placeOf, preferred, qualityOf, readSaved, repoName, savedBytes, twinOf, type Computer, type SavedModel } from '$lib/features/models/offers';
import { CardQueue, OfferCard } from '$lib/features/models/offers.svelte';
import { drawOrder, knownModel, knownRepo } from '$lib/features/models/suggestions';
import { pickView } from '$lib/features/onboarding/picks';

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const computer: Computer = { memory: 16 * GB, drive: 2000 * MB, free: 60 * GB };

const catalog = (repo: string, sizes: Record<string, number>, more: Partial<Catalog> = {}): Catalog => {
	const file = (name: string, bytes: number, quant: string) => ({ name, url: `https://huggingface.co/${repo}/resolve/main/${name}`, size_bytes: bytes, quant });
	return {
		repo, revision: 'main', gated: false, downloads: 5000, likes: 3, pipeline_tag: 'text-generation', architecture: 'x', params: 8e9, context_length: 32768, supports_tools: true, supports_vision: false,
		moe: false, active_params: null, model_card_url: `https://huggingface.co/${repo}`,
		files: Object.entries(sizes).map(([quant, gb]) => ({ ...file(`m-${quant}.gguf`, gb * GB, quant), parts: 1, sha256: '' })),
		projectors: [file('mmproj-Q8_0.gguf', 400 * MB, 'Q8_0'), file('mmproj-F16.gguf', 800 * MB, 'F16')],
		mtp_files: [file('mtp-Q8_0.gguf', 300 * MB, 'Q8_0')],
		...more
	} as Catalog;
};

const model = (values: Partial<LibraryModel>): LibraryModel => ({ id: 'a', display_name: 'A', path: 'C:/m/a.gguf', size_bytes: GB, favorite: false, available: true, missing: false, draft_only: false, metadata: {}, ...values }) as LibraryModel;

const saved = (repo: string, gb: number, at: number, more: Partial<SavedModel> = {}): SavedModel => ({
	...offerOfSearch({ id: repo, downloads: 1, likes: 1, pipeline_tag: '', tags: [] }), params: 8e9, files: [{ name: 'm-Q4_K_M.gguf', quant: 'Q4_K_M', size_bytes: gb * GB }], best: 'm-Q4_K_M.gguf', at, withVision: '', withMtp: '', ...more
});

afterEach(() => vi.restoreAllMocks());

describe('a model to download', () => {
	it('is called by its repository, without the kind of the files', () => {
		expect(repoName('bartowski/Qwen_Qwen3-30B-A3B-GGUF')).toBe('Qwen_Qwen3-30B-A3B');
		expect(repoName('mradermacher/Some-Model-i1-GGUF')).toBe('Some-Model');
		expect(repoName('x/gguf')).toBe('gguf');
	});

	it('says the quality of a quantization in words', () => {
		const words = Object.fromEntries(['F16', 'BF16', 'F32', 'Q8_0', 'UD-Q8_K_XL', 'Q6_K', 'Q5_K_M', 'Q4_K_M', 'UD-Q4_K_XL', 'Q4_K_S', 'UD-IQ4_NL', 'IQ4_XS', 'UD-IQ4_XXS', 'Q3_K_M', 'IQ2_XXS', 'UD-Q1_K_XL', ''].map((quant) => [quant, qualityOf(quant)]));
		expect(words).toEqual({
			F16: 'quality.full', BF16: 'quality.full', F32: 'quality.full', Q8_0: 'quality.same', 'UD-Q8_K_XL': 'quality.same', Q6_K: 'quality.high6', Q5_K_M: 'quality.high', Q4_K_M: 'quality.balanced',
			'UD-Q4_K_XL': 'quality.balanced', Q4_K_S: 'quality.balancedSmall', 'UD-IQ4_NL': 'quality.balanced', IQ4_XS: 'quality.balancedSmall', 'UD-IQ4_XXS': 'quality.balancedSmall', Q3_K_M: 'quality.low',
			IQ2_XXS: 'quality.lowest', 'UD-Q1_K_XL': 'quality.lowest', '': undefined
		});
	});

	it('recommends a version of 4 bits that fits, with the part that reads images', () => {
		const offer = offerOfCatalog(catalog('x/Some-8B-GGUF', { Q3_K_M: 4, Q4_K_M: 5, Q8_0: 9 }), computer);
		expect(offer.best).toBe('m-Q4_K_M.gguf');
		expect(offer).toMatchObject({ name: 'Some-8B', owner: 'x', moe: false, tools: true, params: 8e9 });
		expect(preferred(offer.vision)?.quant).toBe('F16');
		// On a small computer the version of 4 bits does not fit.
		expect(offerOfCatalog(catalog('x/Some-8B-GGUF', { Q3_K_M: 2, Q4_K_M: 12 }), { ...computer, memory: 8 * GB }).best).toBe('m-Q3_K_M.gguf');
	});

	it('every recommended model is known by its shown name, and is judged as before', () => {
		for (const item of drawOrder()) {
			expect(knownModel(item.name, item.params)?.match.source).toBe(item.match.source);
			expect(knownRepo(item.repo)).toBeDefined();
			const offer = offerOfSuggestion(item);
			const { view, speed } = judged(offer, offer.files[0]!, computer, item.projector?.bytes);
			if (knownModel(item.name, item.params)?.repo === item.repo) expect(view).toEqual(pickView(item, computer.memory, computer.drive));
			expect(speed).toBeGreaterThan(0);
		}
	});

	it('a known model from another repository keeps its division in another size', () => {
		const known = knownRepo('unsloth/Qwen4-35B-A3B-GGUF')!;
		const other = offerOfCatalog(catalog('someone/Qwen4-35B-A3B-GGUF', { Q4_K_M: 20 }, { moe: true, params: 35e9, active_params: 3e9 }), computer);
		expect(other.ple).toBe(known.ple);
		expect(judged(other, other.files[0]!, computer).view.fit).toBe('ssd');
	});

	it('a mixture of experts without a number of active weights has no speed', () => {
		const offer = offerOfCatalog(catalog('x/New-90B-GGUF', { Q4_K_M: 40 }, { moe: true, params: 90e9, active_params: null }), computer);
		expect(judged(offer, offer.files[0]!, computer).speed).toBeUndefined();
		const told = offerOfCatalog(catalog('x/New-90B-GGUF', { Q4_K_M: 40 }, { moe: true, params: 90e9, active_params: 9e9 }), computer);
		expect(judged(told, told.files[0]!, computer).speed).toBeGreaterThan(0);
	});
});

describe('the same model in the library', () => {
	const offer = { repo: 'unsloth/Qwen3-30B-A3B-Instruct-GGUF', name: 'Qwen3-30B-A3B-Instruct', base: 'Qwen/Qwen3-30B-A3B-Instruct', params: 30e9 };

	it('knows a name in another spelling and version', () => {
		expect(modelKey('Qwen3-30B-A3B-Instruct-Q4_K_M.gguf')).toBe('qwen330ba3b');
		expect(modelKey('Qwen3 30B-A3B')).toBe('qwen330ba3b');
		expect(modelKey('qwen3-30b-a3b-UD-IQ4_NL')).toBe('qwen330ba3b');
		expect(modelKey('Qwen3-30B-A3B-Thinking')).not.toBe('qwen330ba3b');
	});

	it.each([
		['the same repository', { metadata: { source_repo: 'unsloth/qwen3-30b-a3b-instruct-gguf', params: 30e9 } }],
		['the same original model', { metadata: { source_base: 'Qwen/Qwen3-30B-A3B-Instruct', params: 30.5e9 } }],
		['the same name', { display_name: 'Qwen3 30B-A3B', metadata: { params: 30e9 } }],
		['the same name, after the user gave another one', { display_name: 'Mine', auto_name: 'Qwen3 30B-A3B' }]
	])('%s', (_, values) => expect(twinOf(offer, [model(values as Partial<LibraryModel>)])).toBeDefined());

	it.each([
		['another size', { display_name: 'Qwen3 30B-A3B', metadata: { params: 4e9 } }],
		['another model', { display_name: 'Qwen3 8B', metadata: { params: 30e9 } }],
		['a file that is gone', { display_name: 'Qwen3 30B-A3B', available: false }],
		['a file that only makes another model faster', { display_name: 'Qwen3 30B-A3B', draft_only: true }],
		['no original model on both sides', { display_name: 'B', metadata: { source_base: '' } }]
	])('not %s', (_, values) => expect(twinOf({ ...offer, base: '' }, [model(values as Partial<LibraryModel>)])).toBeUndefined());
});

describe('the models that were saved for later', () => {
	it('come in the order that helps, and the last saved first in each group', () => {
		const list = [
			saved('a/none', 60, 9),
			saved('a/here', 5, 8, { name: 'Here 8B' }),
			saved('a/room', 13, 7),
			saved('a/old', 4, 1),
			saved('a/unknown', 0, 6, { files: [] }),
			saved('a/new', 4, 5)
		];
		const small = { ...computer, memory: 32 * GB, free: 10 * GB };
		const library = [model({ display_name: 'Here 8B', metadata: { params: 8e9 } })];
		expect(orderSaved(list, small, library).map((item) => item.repo)).toEqual(['a/new', 'a/old', 'a/unknown', 'a/room', 'a/here', 'a/none']);
		const reasons = Object.fromEntries(list.map((item) => [item.repo, placeOf(item, small, library).reason]));
		expect(reasons).toEqual({ 'a/none': 'none', 'a/here': 'here', 'a/room': 'room', 'a/old': 'now', 'a/unknown': 'now', 'a/new': 'now' });
		expect(placeOf(list[2]!, small, library).missingBytes).toBe(3 * GB);
		// Room was made and the other version was deleted: both move up by themselves.
		expect(orderSaved(list, { ...small, free: 80 * GB }, []).slice(0, 2).map((item) => item.repo)).toEqual(['a/here', 'a/room']);
	});

	it('a model that is whole in memory comes before one that reads from the SSD', () => {
		const moe = saved('a/moe', 17, 9, { moe: true, params: 30e9, active: 3e9 });
		expect(orderSaved([moe, saved('a/whole', 4, 1)], computer, []).map((item) => item.repo)).toEqual(['a/whole', 'a/moe']);
	});

	it('leave when a download of them ended after they were saved', () => {
		const item = saved('a/b', 4, 5_000_000);
		const job = { url: 'https://huggingface.co/a/b/resolve/main/x.gguf', status: 'completed', completed_at: 6_000 };
		expect(arrived(item, [job])).toBe(true);
		expect(arrived(item, [{ ...job, completed_at: 4_000 }])).toBe(false);
		expect(arrived(item, [{ ...job, status: 'downloading' }])).toBe(false);
		expect(arrived(item, [{ ...job, part_of: 'C:/m/x.gguf' }])).toBe(false);
		expect(arrived(item, [{ ...job, url: 'https://huggingface.co/a/b2/resolve/main/x.gguf' }])).toBe(false);
		// The list of downloads was emptied, and the library knows where the file came from.
		expect(arrived(item, [], [model({ metadata: { source_repo: 'a/b' }, added_ms: 5_000_001 })])).toBe(true);
		expect(arrived(item, [], [model({ metadata: { source_repo: 'a/b' }, added_ms: 4_999_999 })])).toBe(false);
	});

	it('are read with care from the settings', () => {
		const good = saved('a/b', 4, 7, { vision: [{ name: 'v', quant: 'F16', size_bytes: 5 }], withVision: 'v' });
		expect(readSaved(JSON.parse(JSON.stringify([good])))).toEqual([good]);
		expect(readSaved(undefined)).toEqual([]);
		expect(readSaved([null, 3, {}, { repo: '../x' }, { repo: 'a/b', at: 'x', files: [{ name: 3 }], vision: 'no' }, { repo: 'a/b' }])).toEqual([{ ...saved('a/b', 0, 0), params: 0, downloads: 0, files: [], best: '' }]);
		expect(savedBytes(good)).toBe(4 * GB + 5);
	});

	it('all of them take less than the settings can hold', () => {
		const long = { name: 'UD-IQ4_NL/'.padEnd(120, 'x'), quant: 'UD-IQ4_NL', size_bytes: 123_456_789_012, parts: 12 };
		const item = saved('some-long-owner-name/'.padEnd(110, 'y'), 4, 1_798_589_834_316, { files: [long], best: long.name, vision: [long, long], mtp: [long], withVision: long.name, withMtp: long.name, base: 'z'.repeat(100) });
		expect(MOST_SAVED * JSON.stringify(item).length).toBeLessThan(200 * 1024);
	});

	it('count the days by the calendar', () => {
		const now = new Date(2026, 11, 30, 0, 30).getTime();
		expect(daysSince(new Date(2026, 11, 30, 0, 5).getTime(), now)).toBe(0);
		expect(daysSince(new Date(2026, 11, 29, 23, 50).getTime(), now)).toBe(1);
		expect(daysSince(new Date(2026, 11, 20, 12).getTime(), now)).toBe(10);
		expect(daysSince(now + 5000, now)).toBe(0);
	});
});

describe('a card', () => {
	const answers = (value: Catalog | Error) => vi.spyOn(globalThis, 'fetch').mockImplementation(async () => (value instanceof Error ? Promise.reject(value) : new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })));

	it('counts what downloads, and gives its addresses', async () => {
		answers(catalog('x/Some-8B-GGUF', { Q4_K_M: 5, Q8_0: 9 }));
		const card = new OfferCard(offerOfSearch({ id: 'x/Some-8B-GGUF', downloads: 5, likes: 1, pipeline_tag: '', tags: [] }), () => computer);
		expect(card.version).toBeUndefined();
		await Promise.all([card.load(), card.load()]);
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(card.bytes).toBe(5 * GB + 800 * MB);
		card.use('mtp', true);
		card.chooseFile('vision', 'mmproj-Q8_0.gguf');
		card.choose('m-Q8_0.gguf');
		flushSync();
		expect(card.bytes).toBe(9 * GB + 700 * MB);
		expect(card.addresses()).toEqual({ url: 'https://huggingface.co/x/Some-8B-GGUF/resolve/main/m-Q8_0.gguf', extra: ['mmproj-Q8_0.gguf', 'mtp-Q8_0.gguf'].map((name) => `https://huggingface.co/x/Some-8B-GGUF/resolve/main/${name}`) });
		card.use('vision', false);
		expect(card.addresses()!.extra).toHaveLength(1);
		// It comes back from the settings as it was.
		const kept = readSaved([JSON.parse(JSON.stringify(card.saved(7)))])[0]!;
		const again = new OfferCard(kept, () => computer, kept);
		expect(again.version?.name).toBe('m-Q8_0.gguf');
		expect(again.uses('vision')).toBe(false);
		expect(again.uses('mtp')).toBe(true);
		expect(again.bytes).toBe(card.bytes);
	});

	it('downloads the version that it showed, also when another one would be recommended now', () => {
		const item = saved('x/Some-8B-GGUF', 4, 1, { files: [{ name: 'm-Q3_K_M.gguf', quant: 'Q3_K_M', size_bytes: 4 * GB }], best: 'm-Q3_K_M.gguf' });
		const card = new OfferCard(item, () => computer, item);
		card.take(catalog('x/Some-8B-GGUF', { Q3_K_M: 4, Q4_K_M: 5 }));
		expect(card.version?.name).toBe('m-Q3_K_M.gguf');
		expect(card.replaced).toBe(false);
		expect(card.uses('vision')).toBe(true);
	});

	it('says when its version is not in the repository any more', () => {
		const item = saved('x/Some-8B-GGUF', 4, 1);
		const card = new OfferCard(item, () => computer, item);
		card.take(catalog('x/Some-8B-GGUF', { Q3_K_M: 4, Q4_0: 5 }));
		expect(card.replaced).toBe(true);
		expect(card.version?.name).toBe('m-Q4_0.gguf');
		card.choose('m-Q3_K_M.gguf');
		expect(card.replaced).toBe(false);
	});

	it('tells a failure, and asks again', async () => {
		const asked = answers(new Error('no network'));
		const card = new OfferCard(offerOfSearch({ id: 'x/y', downloads: 5, likes: 1, pipeline_tag: '', tags: [] }), () => computer);
		expect(await card.load()).toBeUndefined();
		expect(card.problem).toBeTruthy();
		asked.mockRestore();
		answers(catalog('x/y', { Q4_K_M: 5 }));
		await card.load();
		expect(card.problem).toBeNull();
		expect(card.version?.quant).toBe('Q4_K_M');
	});

	it('waits for its turn, and a card that went away is not asked for', async () => {
		const release: (() => void)[] = [];
		const asked: string[] = [];
		vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
			const repo = new URL(String(url), 'http://x').searchParams.get('repo')!;
			asked.push(repo);
			await new Promise<void>((done) => release.push(done));
			return new Response(JSON.stringify(catalog(repo, { Q4_K_M: 1 })), { headers: { 'Content-Type': 'application/json' } });
		});
		const queue = new CardQueue(2);
		const cards = ['a/1', 'a/2', 'a/3', 'a/4'].map((repo) => new OfferCard(offerOfSearch({ id: repo, downloads: 5, likes: 1, pipeline_tag: '', tags: [] }), () => computer));
		const leave = cards.map((card) => queue.add(card));
		expect(asked).toEqual(['a/1', 'a/2']);
		leave[2]!();
		release.forEach((done) => done());
		await vi.waitFor(() => expect(asked).toEqual(['a/1', 'a/2', 'a/4']));
	});
});
