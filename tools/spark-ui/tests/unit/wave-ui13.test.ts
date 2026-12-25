// Wave UI-13, part 4: the sampling profiles. Which values a request has, what an arrow brings back, saving, deleting, and the move
// of the old values that were for every model.
import { Blob as FileBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '$lib/api/client';
import type { LibraryModel } from '$lib/api/types';
import { ChatStore } from '$lib/features/chat/chat.svelte';
import { chatDefaults, effectiveSettings } from '$lib/features/chat/settings';
import { importSampling, readTransfer } from '$lib/features/chat/transfer';
import { SamplingStore } from '$lib/features/sampling/sampling.svelte';
import { activeProfile, defaultSamplers, engineDefaults, fits, modelProfile, NO_PROFILE, overMaker, PROFILE_KEY, requestSampling, samplingKeys, samplingOf, savedValue, sourceOf, type ModelSampling, type SamplingModel, type SamplingProfile } from '$lib/features/sampling/values';
import type { ToolsStore } from '$lib/features/tools/tools.svelte';
import { LiveState } from '$lib/state/live.svelte';

beforeEach(() => void vi.stubGlobal('Blob', FileBlob));
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const refused = (status: number) => new ApiError(status, 'x', '');
const own: SamplingProfile = { id: 'p1', name: 'Stories', values: { temperature: 1.3, seed: 7 }, created_at: 1, revision: 1 };
const gemma: SamplingModel = { id: 'gemma', display_name: 'Gemma', sampling: { source: 'file', repo: null, values: { temperature: 1, top_k: 64, top_p: 0.95 } }, metadata: { sampling: { temperature: 1, top_k: 64, top_p: 0.95 } } };
const card: SamplingModel = { id: 'card', display_name: 'Card', sampling: { source: 'hub', repo: 'a/b', values: { temperature: 0.6 } } };
const plain: SamplingModel = { id: 'plain', display_name: 'Plain' };
const none = { profiles: [own], models: {} };

describe('the profile of a conversation', () => {
	it('is the one of its model, none, or one of the user', () => {
		expect(activeProfile(undefined, gemma, none)).toMatchObject({ kind: 'model', name: 'Gemma', values: { temperature: 1, top_k: 64 } });
		expect(activeProfile(undefined, plain, none).kind).toBe('none');
		expect(activeProfile(undefined, undefined, none).kind).toBe('none');
		expect(activeProfile(NO_PROFILE, gemma, none)).toMatchObject({ kind: 'none', values: {} });
		expect(activeProfile('p1', gemma, none)).toMatchObject({ kind: 'own', id: 'p1', name: 'Stories', values: { temperature: 1.3 } });
	});

	it('goes with the model only when it is the one of the model, and a deleted one gives it back', () => {
		for (const model of [gemma, card, plain]) {
			expect(activeProfile('p1', model, none).name).toBe('Stories');
			expect(activeProfile(NO_PROFILE, model, none).kind).toBe('none');
		}
		expect(activeProfile(undefined, card, none).values).toEqual({ temperature: 0.6 });
		expect(activeProfile('gone', gemma, none)).toMatchObject({ kind: 'model', name: 'Gemma' });
		expect(activeProfile('gone', plain, none).kind).toBe('none');
	});

	it('has what the user saved over the maker, and a profile that the user made stands alone', () => {
		const over: ModelSampling = { own: false, name: null, values: { temperature: 0.4 }, revision: 2 };
		expect(modelProfile(gemma, over)).toMatchObject({ name: 'Gemma', values: { temperature: 0.4, top_k: 64, top_p: 0.95 } });
		// Values that came from Hugging Face later do not replace it.
		const mine: ModelSampling = { own: true, name: 'Mine', values: { top_k: 5 }, revision: 1 };
		expect(modelProfile(card, mine)).toMatchObject({ name: 'Mine', values: { top_k: 5 }, maker: null });
		expect(modelProfile(plain, mine)?.name).toBe('Mine');
		expect(modelProfile(plain, undefined)).toBeNull();
	});

	it('tells where each value comes from, and what the arrow brings back', () => {
		const record: ModelSampling = { own: false, name: null, values: { top_k: 10 }, revision: 1 };
		const profile = modelProfile(gemma, record)!;
		const changes = { temperature: 0.2 };
		expect((['temperature', 'top_k', 'top_p', 'min_p'] as const).map((key) => sourceOf(key, profile, changes))).toEqual(['changed', 'profile', 'file', 'engine']);
		expect(sourceOf('temperature', modelProfile(card, undefined)!, {})).toBe('hub');
		expect((['temperature', 'top_k', 'min_p', 'samplers', 'seed'] as const).map((key) => savedValue(key, profile))).toEqual([1, 10, engineDefaults.min_p, defaultSamplers, null]);
	});
});

describe('the values of a request', () => {
	it('are the profile with the changes of the conversation over it', () => {
		expect(requestSampling(activeProfile(undefined, gemma, none), { top_k: 3 }, gemma)).toEqual({ temperature: 1, top_k: 3, top_p: 0.95 });
		expect(requestSampling(activeProfile(undefined, plain, none), {}, plain)).toEqual({});
	});

	it('name the values of the engine when the file of the model would bring others', () => {
		expect(requestSampling(activeProfile(NO_PROFILE, gemma, none), {}, gemma)).toEqual({ temperature: 0.8, top_k: 40, top_p: 0.95 });
		expect(requestSampling(activeProfile('p1', gemma, none), {}, gemma)).toEqual({ temperature: 1.3, top_k: 40, top_p: 0.95, seed: 7 });
	});

	it('leave out what an old conversation holds wrong', () => {
		expect(samplingOf({ temperature: null, top_k: 'x', top_p: 2, min_p: 0.1, seed: 1.5, samplers: ' ', systemPrompt: 'a' })).toEqual({ min_p: 0.1 });
		expect(fits('seed', -1)).toBe(true);
		expect(fits('top_k', 2.5)).toBe(false);
	});

	it('do not come from the general settings any more', () => {
		expect(effectiveSettings({ ...chatDefaults, temperature: 0.7, max_tokens: 50 }, { temperature: 1.2 }, { top_k: 9 })).toMatchObject({ temperature: null, top_k: 9, max_tokens: 50 });
	});
});

describe('the store of the profiles', () => {
	const live = () => new LiveState();

	it('keeps for a model only what differs from its maker, and nothing when it is the same again', async () => {
		const save = vi.spyOn(api, 'saveModelSampling').mockImplementation(async (_, profile, revision) => profile && { ...profile, revision: revision + 1 });
		const store = new SamplingStore(live());
		await store.changeModel(gemma, { temperature: 0.4, top_k: 64 });
		expect(save).toHaveBeenLastCalledWith('gemma', { own: false, name: null, values: { temperature: 0.4 } }, 0);
		await store.changeModel(gemma, { temperature: 1 });
		expect(save).toHaveBeenLastCalledWith('gemma', null, 1);
		expect(store.models).toEqual({});
		expect(overMaker({ temperature: 1, seed: 3 }, gemma.sampling)).toEqual({ seed: 3 });
	});

	it('puts its change over what another window saved a moment before', async () => {
		vi.spyOn(api, 'getSampling').mockResolvedValue({ profiles: [{ ...own, values: { temperature: 1.3, top_k: 8 }, revision: 5 }], models: {}, revision: 9 });
		const save = vi.spyOn(api, 'saveSampling').mockRejectedValueOnce(refused(409)).mockImplementation(async (_, profile, revision) => ({ ...own, ...profile, revision: revision + 1 }));
		const store = new SamplingStore(live());
		store.profiles = [own];
		await store.change('p1', { values: { temperature: 0.9 } });
		expect(save).toHaveBeenLastCalledWith('p1', { name: 'Stories', values: { temperature: 0.9, top_k: 8 } }, 5);
		expect(store.profiles[0]?.revision).toBe(6);
	});

	it('moves the values that were for every model to a profile, once, and only the sampling leaves the settings', async () => {
		const state = live();
		state.apply('ui', { revision: 1, values: { chat: { temperature: 0.3, top_k: null, systemPrompt: 'Short.', max_tokens: 90 } } } as never);
		vi.spyOn(api, 'getSampling').mockResolvedValue({ profiles: [], models: {}, revision: 1 });
		const create = vi.spyOn(api, 'createSampling').mockImplementation(async (profile) => ({ ...own, ...profile, id: 'new' }));
		const settings = vi.spyOn(api, 'setUiPreferences').mockImplementation(async (patch) => ({ revision: 2, values: patch }) as never);
		const store = new SamplingStore(state);
		expect(await store.moveOldValues('Old')).toBe(true);
		expect(create).toHaveBeenCalledWith({ name: 'Old', values: { temperature: 0.3 } });
		expect(settings).toHaveBeenCalledWith({ chat: { systemPrompt: 'Short.', max_tokens: 90 } });
		expect(await store.moveOldValues('Old')).toBe(false);
		expect(create).toHaveBeenCalledTimes(1);
	});
});

describe('a conversation with profiles', () => {
	function chatWith(models: SamplingModel[]) {
		const state = new LiveState();
		state.apply('library', { models: models as unknown as LibraryModel[] } as never);
		state.apply('models', { data: models.map((model) => ({ id: model.id, status: { value: 'loaded' } })) });
		const store = new SamplingStore(state);
		store.profiles = [own];
		const chat = new ChatStore(state, {} as ToolsStore, undefined, undefined, store);
		chat.chosen = models[0]!.id;
		return { chat, store };
	}

	it('drops its unsaved changes with another profile, and brings them back', () => {
		const { chat } = chatWith([gemma]);
		void chat.setConversationSettings({ temperature: 0.1, systemPrompt: 'Short.' });
		expect(chat.settings).toMatchObject({ temperature: 0.1, top_k: 64 });
		const undo = chat.chooseSampling('p1');
		expect(chat.overrides).toEqual({ systemPrompt: 'Short.', [PROFILE_KEY]: 'p1' });
		expect(chat.settings.temperature).toBe(1.3);
		undo!();
		expect(chat.overrides).toEqual({ systemPrompt: 'Short.', temperature: 0.1 });
		void chat.resetConversationSettings(samplingKeys);
		expect(chat.chooseSampling(NO_PROFILE)).toBeNull();
		expect(chat.settings).toMatchObject({ temperature: 0.8, top_k: 40 });
	});

	it('keeps a value that moved again while the save ran', () => {
		const { chat } = chatWith([gemma]);
		void chat.setConversationSettings({ temperature: 0.1, top_k: 5 });
		const done = chat.savingSampling();
		void chat.setConversationSettings({ temperature: 0.2 });
		done({ temperature: 0.1, top_k: 5 });
		expect(chat.overrides).toEqual({ temperature: 0.2 });
		done({}, 'p1');
		expect(chat.overrides).toEqual({ temperature: 0.2, [PROFILE_KEY]: 'p1' });
		done({}, '');
		expect(chat.overrides).toEqual({ temperature: 0.2 });
	});

	it('has the values of a profile that was saved in another window', () => {
		const { chat, store } = chatWith([gemma]);
		void chat.setConversationSettings({ top_k: 5 });
		store.models = { gemma: { own: false, name: null, values: { temperature: 0.5 }, revision: 1 } };
		expect(chat.settings).toMatchObject({ temperature: 0.5, top_k: 5 });
	});
});

describe('the profiles in a backup', () => {
	it('come back, and what is there already stays', async () => {
		const record = { own: false, name: null, values: { temperature: 0.4 }, revision: 3 };
		const lines = [{ type: 'spark-edge-conversations', version: 1 }, { type: 'sampling-profile', profile: own }, { type: 'model-sampling', key: 'k1', profile: record }, { type: 'sampling-profile', profile: { name: 'bad' } }];
		const found = await readTransfer(new Blob([lines.map((line) => JSON.stringify(line)).join('\n')]));
		expect(found.sampling).toEqual([{ key: null, profile: own }, { key: 'k1', profile: record }]);
		vi.spyOn(api, 'createSampling').mockRejectedValue(refused(409));
		const model = vi.spyOn(api, 'restoreModelSampling').mockResolvedValue(null);
		expect(await importSampling(found.sampling)).toEqual({ done: 1, skipped: 1, failed: 0 });
		expect(model).toHaveBeenCalledWith('k1', { own: false, name: null, values: { temperature: 0.4 } });
	});
});
