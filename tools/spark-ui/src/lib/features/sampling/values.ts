// The sampling profile of a conversation (wave UI-13): the values that decide how free an answer is. A conversation has the
// profile of its model, a profile of the user, or none. What the user changes stays in the conversation until it is saved to
// the profile. The engine decides every value that nobody set.
import type { MessageKey } from '$lib/i18n';
import type { Level } from '$lib/state/preferences.svelte';

export const samplingKeys = [
	'temperature',
	'top_k',
	'top_p',
	'min_p',
	'repeat_penalty',
	'repeat_last_n',
	'presence_penalty',
	'frequency_penalty',
	'dry_multiplier',
	'dry_base',
	'dry_allowed_length',
	'dry_penalty_last_n',
	'xtc_probability',
	'xtc_threshold',
	'typ_p',
	'dynatemp_range',
	'dynatemp_exponent',
	'samplers',
	'seed'
] as const;

export type SamplingKey = (typeof samplingKeys)[number];
export type NumberKey = Exclude<SamplingKey, 'samplers' | 'seed'>;
export type SamplingValues = { [K in Exclude<SamplingKey, 'samplers'>]?: number } & { samplers?: string };

// A profile of the user, as the manager keeps it (/api/sampling-profiles).
export interface SamplingProfile {
	id: string;
	name: string;
	values: SamplingValues;
	created_at: number;
	revision: number;
}

// What the user saved for one model: changes over the values of its maker, or (own) a profile that stands in their place.
export interface ModelSampling {
	own: boolean;
	name: string | null;
	values: SamplingValues;
	revision: number;
}

export interface SamplingState {
	profiles: SamplingProfile[];
	models: Record<string, ModelSampling>;
	revision: number;
}

// The values that the maker of a model recommends: in its file, in the list of this program, or on Hugging Face.
export interface MakerSampling {
	source: 'file' | 'list' | 'hub';
	repo: string | null;
	values: SamplingValues;
}

export interface SamplingModel {
	id: string;
	display_name: string;
	sampling?: MakerSampling | null;
	metadata?: { sampling?: SamplingValues } | null;
}

// The values of the engine when a request does not set them.
export const engineDefaults = {
	temperature: 0.8,
	top_p: 0.95,
	top_k: 40,
	min_p: 0.05,
	repeat_penalty: 1,
	presence_penalty: 0,
	frequency_penalty: 0,
	repeat_last_n: 64,
	dry_multiplier: 0,
	dry_base: 1.75,
	dry_allowed_length: 2,
	dry_penalty_last_n: -1,
	xtc_probability: 0,
	xtc_threshold: 0.1,
	typ_p: 1,
	dynatemp_range: 0,
	dynatemp_exponent: 1
} as const satisfies Record<NumberKey, number>;

export const defaultSamplers = 'penalties;dry;top_n_sigma;top_k;typ_p;top_p;min_p;xtc;temperature';

// The name of the engine for each setting, on its own line under the name in the language of the user.
export const samplingTerms: Record<SamplingKey, string> = {
	temperature: 'Temperature',
	top_k: 'Top K',
	top_p: 'Top P',
	min_p: 'Min P',
	repeat_penalty: 'Repeat penalty',
	repeat_last_n: 'Repeat last N',
	presence_penalty: 'Presence penalty',
	frequency_penalty: 'Frequency penalty',
	dry_multiplier: 'DRY multiplier',
	dry_base: 'DRY base',
	dry_allowed_length: 'DRY allowed length',
	dry_penalty_last_n: 'DRY last N',
	xtc_probability: 'XTC probability',
	xtc_threshold: 'XTC threshold',
	typ_p: 'Typical P',
	dynatemp_range: 'Dynatemp range',
	dynatemp_exponent: 'Dynatemp exponent',
	samplers: 'Samplers',
	seed: 'Seed'
};

export interface SamplingField {
	key: NumberKey;
	// What the box takes.
	min: number;
	max: number;
	// What the slider covers. A number past its end still goes in the box.
	from?: number;
	to?: number;
	step: number;
	level: Level;
}

export const samplingFields: readonly SamplingField[] = [
	{ key: 'temperature', min: 0, max: 5, to: 2, step: 0.05, level: 'basic' },
	{ key: 'top_k', min: 0, max: 1_000_000, to: 200, step: 1, level: 'advanced' },
	{ key: 'top_p', min: 0, max: 1, step: 0.01, level: 'advanced' },
	{ key: 'min_p', min: 0, max: 1, step: 0.01, level: 'advanced' },
	{ key: 'repeat_penalty', min: 0, max: 10, from: 0.5, to: 2, step: 0.01, level: 'advanced' }
];

export interface SamplingGroup {
	title: MessageKey;
	hint: MessageKey;
	fields: readonly SamplingField[];
}

const dev = (key: NumberKey, min: number, max: number, step: number, to = max, from = min): SamplingField => ({ key, min, max, from, to, step, level: 'developer' });

export const samplingGroups: readonly SamplingGroup[] = [
	{ title: 'smp.penalties', hint: 'smp.penaltiesHint', fields: [dev('repeat_last_n', -1, 1_000_000, 1, 2048), dev('presence_penalty', -10, 10, 0.05, 2, -2), dev('frequency_penalty', -10, 10, 0.05, 2, -2)] },
	{ title: 'smp.dry', hint: 'smp.dryHint', fields: [dev('dry_multiplier', 0, 10, 0.05, 2), dev('dry_base', 1, 10, 0.05, 4), dev('dry_allowed_length', 0, 1000, 1, 20), dev('dry_penalty_last_n', -1, 1_000_000, 1, 8192)] },
	{ title: 'smp.xtc', hint: 'smp.xtcHint', fields: [dev('xtc_probability', 0, 1, 0.01), dev('xtc_threshold', 0, 1, 0.01, 0.5)] },
	{ title: 'smp.typical', hint: 'smp.typicalHint', fields: [dev('typ_p', 0, 1, 0.01), dev('dynatemp_range', 0, 5, 0.05, 2), dev('dynatemp_exponent', 0, 10, 0.05, 4)] }
];

// The settings that only a developer sees.
export const moreKeys: readonly SamplingKey[] = [...samplingGroups.flatMap((group) => group.fields.map((field) => field.key)), 'samplers', 'seed'];

const rules = new Map([...samplingFields, ...samplingGroups.flatMap((group) => group.fields)].map((field) => [field.key as SamplingKey, field]));

// Whether a stored value fits its setting. Old conversations and settings can hold others.
export function fits(key: SamplingKey, value: unknown): value is number | string {
	if (key === 'samplers') return typeof value === 'string' && value.trim() !== '' && value.length <= 400;
	if (typeof value !== 'number' || !Number.isFinite(value)) return false;
	if (key === 'seed') return Number.isInteger(value) && value >= -1 && value <= 4_294_967_295;
	const rule = rules.get(key)!;
	return value >= rule.min && value <= rule.max && (rule.step < 1 || Number.isInteger(value));
}

// The sampling values in a set of stored settings. The others, and an empty value, are left out.
export function samplingOf(settings: Readonly<Record<string, unknown>> | null | undefined): SamplingValues {
	const result: Record<string, unknown> = {};
	for (const key of samplingKeys) if (settings && fits(key, settings[key])) result[key] = settings[key];
	return result as SamplingValues;
}

export const PROFILE_KEY = 'sampling_profile';
export const NO_PROFILE = 'none';

// Where the shown value comes from.
export type SamplingSource = 'changed' | 'profile' | 'file' | 'list' | 'hub' | 'engine';

export interface ActiveProfile {
	// model: the profile of the model. own: a profile of the user. none: the values of the engine.
	kind: 'model' | 'own' | 'none';
	id: string | null;
	name: string;
	values: SamplingValues;
	// The values of the maker that show in this profile.
	maker: MakerSampling | null;
	// What the user saved for this model.
	record: ModelSampling | null;
}

// The profile of a model: what the user made for it, or the values of its maker with what the user saved over them.
export function modelProfile(model: SamplingModel | undefined, record: ModelSampling | undefined): ActiveProfile | null {
	const maker = model?.sampling ?? null;
	if (!model || (!maker && !record)) return null;
	const own = record?.own === true;
	return {
		kind: 'model',
		id: null,
		name: (own && record?.name) || model.display_name,
		values: own ? record!.values : { ...maker?.values, ...record?.values },
		maker: own ? null : maker,
		record: record ?? null
	};
}

const nothing: ActiveProfile = { kind: 'none', id: null, name: '', values: {}, maker: null, record: null };

// The profile that a conversation uses with a model. choice is "sampling_profile" of the conversation: nothing for the profile of
// the model, "none", or the id of a profile of the user. A deleted profile gives the one of the model.
export function activeProfile(choice: unknown, model: SamplingModel | undefined, state: Pick<SamplingState, 'profiles' | 'models'>): ActiveProfile {
	if (choice === NO_PROFILE) return nothing;
	const own = typeof choice === 'string' && choice ? state.profiles.find((item) => item.id === choice) : undefined;
	if (own) return { kind: 'own', id: own.id, name: own.name, values: own.values, maker: null, record: null };
	return modelProfile(model, model && state.models[model.id]) ?? nothing;
}

export function sourceOf(key: SamplingKey, profile: ActiveProfile, changes: SamplingValues): SamplingSource {
	if (changes[key] !== undefined) return 'changed';
	if (profile.values[key] === undefined) return 'engine';
	if (profile.maker?.values[key] !== undefined && profile.record?.values[key] === undefined) return profile.maker.source;
	return 'profile';
}

// What stands in the field without the changes of the conversation. null: a seed that nobody chose.
export function savedValue(key: SamplingKey, profile: ActiveProfile): number | string | null {
	return profile.values[key] ?? (key === 'seed' ? null : key === 'samplers' ? defaultSamplers : engineDefaults[key]);
}

// The values of a request. The engine takes the values of the model file when a request does not name them, so a profile
// without them sends the value of the engine itself.
export function requestSampling(profile: ActiveProfile, changes: SamplingValues, model: SamplingModel | undefined): SamplingValues {
	const result: Record<string, number | string> = {};
	for (const key of samplingKeys) {
		const value = changes[key] ?? profile.values[key];
		if (value !== undefined) result[key] = value;
		else if (key !== 'seed' && model?.metadata?.sampling?.[key] !== undefined) result[key] = savedValue(key, profile)!;
	}
	return result as SamplingValues;
}

// What stays to save for a model after the changes: only what differs from its maker, so the values of the maker can come back.
export function overMaker(values: SamplingValues, maker: MakerSampling | null | undefined): SamplingValues {
	return Object.fromEntries(Object.entries(values).filter(([key, value]) => maker?.values[key as SamplingKey] !== value)) as SamplingValues;
}

// The same values, whatever their order.
export function sameValues(a: SamplingValues, b: SamplingValues): boolean {
	return samplingKeys.every((key) => a[key] === b[key]);
}
