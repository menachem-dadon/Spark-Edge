// The sampling profiles for the whole window. The manager keeps them, so every window shows the same ones.
import { getContext, setContext } from 'svelte';
import { api, ApiError } from '$lib/api/client';
import type { LiveState } from '$lib/state/live.svelte';
import { overMaker, sameValues, samplingKeys, samplingOf, type MakerSampling, type ModelSampling, type SamplingModel, type SamplingProfile, type SamplingState, type SamplingValues } from './values';

const refused = (reason: unknown, status: number) => reason instanceof ApiError && reason.status === status;

export class SamplingStore implements Pick<SamplingState, 'profiles' | 'models'> {
	profiles = $state<SamplingProfile[]>([]);
	models = $state<Record<string, ModelSampling>>({});
	loaded = $state(false);
	#revision = -1;
	#reading: Promise<void> | null = null;
	#moving = false;

	constructor(readonly live: LiveState) {}

	// Reads the profiles, and again after another window changed them. The records of models are by their ids, so a new model reads
	// them again too.
	load(again = false): Promise<void> {
		if (!again && this.loaded && this.#revision === this.live.sampling) return Promise.resolve();
		if (this.#reading) {
			// The read that runs now may have started before the last change.
			const wanted = this.live.sampling;
			return this.#reading.then(() => (again || this.#revision < wanted ? this.load(again) : undefined));
		}
		this.#reading = this.#read().finally(() => (this.#reading = null));
		return this.#reading;
	}

	async #read(): Promise<void> {
		try {
			this.#apply(await api.getSampling());
		} catch {
			// The values of the makers still show, and the next change reads again.
		}
	}

	#apply(state: SamplingState): void {
		this.profiles = state.profiles;
		this.models = state.models;
		this.#revision = state.revision;
		this.loaded = true;
	}

	#place(profile: SamplingProfile): void {
		this.profiles = [...this.profiles.filter((item) => item.id !== profile.id), profile].sort((a, b) => a.name.localeCompare(b.name));
	}

	// A name can stand once, in any case.
	taken(name: string, ownId = ''): boolean {
		const wanted = name.trim().toLowerCase();
		return this.profiles.some((item) => item.id !== ownId && item.name.toLowerCase() === wanted);
	}

	async create(name: string, values: SamplingValues): Promise<SamplingProfile> {
		const saved = await api.createSampling({ name: name.trim(), values });
		this.#place(saved);
		return saved;
	}

	// Another window can save first. Then the change goes over what it saved.
	async #retry<T>(run: () => Promise<T>): Promise<T> {
		try {
			return await run();
		} catch (reason) {
			if (!refused(reason, 409)) throw reason;
			await this.load(true);
			return run();
		}
	}

	#own(id: string): SamplingProfile {
		const profile = this.profiles.find((item) => item.id === id);
		if (!profile) throw new Error('The profile was deleted.');
		return profile;
	}

	async change(id: string, changes: { name?: string; values?: SamplingValues }): Promise<void> {
		await this.#retry(async () => {
			const { name, values, revision } = this.#own(id);
			this.#place(await api.saveSampling(id, { name: changes.name?.trim() || name, values: { ...values, ...changes.values } }, revision));
		});
	}

	async remove(id: string): Promise<void> {
		try {
			await api.deleteSampling(id);
		} catch (reason) {
			// Another window deleted it a moment ago.
			if (!refused(reason, 404)) throw reason;
		}
		this.profiles = this.profiles.filter((item) => item.id !== id);
	}

	// The same profile again, with its id, so its conversations have it back.
	async restore(profile: SamplingProfile): Promise<void> {
		this.#place(await api.createSampling(profile));
	}

	async #saveModel(model: string, next: (record: ModelSampling | undefined) => Pick<ModelSampling, 'own' | 'name' | 'values'> | null): Promise<void> {
		await this.#retry(async () => {
			const record = this.models[model];
			const value = next(record);
			if (!value && !record) return;
			const saved = await api.saveModelSampling(model, value, record?.revision ?? 0);
			const { [model]: _, ...others } = this.models;
			this.models = saved ? { ...others, [model]: saved } : others;
		});
	}

	// Changes for every conversation of the model. What equals the value of the maker is not kept as a change.
	changeModel(model: SamplingModel, changes: SamplingValues): Promise<void> {
		const maker: MakerSampling | null | undefined = model.sampling;
		return this.#saveModel(model.id, (record) => {
			const values = { ...record?.values, ...changes };
			if (record?.own) return { own: true, name: record.name, values };
			const kept = overMaker(values, maker);
			return Object.keys(kept).length ? { own: false, name: null, values: kept } : null;
		});
	}

	// A profile that the user makes for a model. It stands in the place of the values of the maker.
	makeModel(model: string, name: string, values: SamplingValues): Promise<void> {
		return this.#saveModel(model, () => ({ own: true, name: name.trim(), values }));
	}

	renameModel(model: string, name: string): Promise<void> {
		return this.#saveModel(model, (record) => (record?.own ? { own: true, name: name.trim(), values: record.values } : (record ?? null)));
	}

	// Back to the values of the maker, or to no profile when there are none.
	clearModel(model: string): Promise<void> {
		return this.#saveModel(model, () => null);
	}

	restoreModel(model: string, record: ModelSampling): Promise<void> {
		return this.#saveModel(model, () => ({ own: record.own, name: record.name, values: record.values }));
	}

	// Before the profiles, one set of values in the settings was for every model. It becomes a profile of the user, once.
	async moveOldValues(name: string): Promise<boolean> {
		const stored = this.live.ui?.values.chat;
		if (this.#moving || !stored || typeof stored !== 'object' || !samplingKeys.some((key) => key in stored)) return false;
		this.#moving = true;
		try {
			await this.load();
			if (!this.loaded) return false;
			const values = samplingOf(stored as Record<string, unknown>);
			let made = false;
			for (let copy = 1; copy <= 20 && Object.keys(values).length && !made; ++copy) {
				const title = copy === 1 ? name : `${name} ${copy}`;
				const same = this.profiles.find((item) => item.name.toLowerCase() === title.toLowerCase());
				if (same && !sameValues(same.values, values)) continue;
				made = true;
				if (same) break;
				try {
					await this.create(title, values);
				} catch (reason) {
					// Another window moved them at the same moment.
					if (!refused(reason, 422)) throw reason;
				}
			}
			const rest = Object.fromEntries(Object.entries(stored).filter(([key]) => !(samplingKeys as readonly string[]).includes(key)));
			this.live.apply('ui', await api.setUiPreferences({ chat: rest }));
			return made;
		} catch {
			// The next start tries again. The values are still in the settings.
			return false;
		} finally {
			this.#moving = false;
		}
	}
}

const KEY = Symbol('sampling');

export function setSampling(store: SamplingStore): SamplingStore {
	setContext(KEY, store);
	return store;
}

export function useSampling(): SamplingStore {
	const store = getContext<SamplingStore | undefined>(KEY);
	if (!store) throw new Error('useSampling needs the root layout above it.');
	return store;
}
