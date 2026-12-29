// Chat settings: the defaults for every new conversation (Settings > Chat, kept by the manager in the UI
// preferences under "chat"), and the values one conversation changes for itself (the inspector, 4.8).
// The sampling values come from the profile of the conversation (features/sampling). A value of null is not sent, so the engine decides.
import { samplingKeys, type SamplingKey, type SamplingValues } from '$lib/features/sampling/values';

export type ReasoningChoice = string;
export type StatsMode = 'hidden' | 'short' | 'full';
// A thinking while it is written: one line, the last few lines, or all of it.
export const thinkingViews = ['line', 'timeline', 'full'] as const;
export type ThinkingView = (typeof thinkingViews)[number];

export interface ChatSettings {
	systemPrompt: string;
	reasoning: ReasoningChoice;
	reasoningUnit: 'tokens' | 'time';
	reasoningLow: number;
	reasoningMedium: number;
	reasoningHigh: number;
	reasoningMax: number;
	reasoningLowSeconds: number;
	reasoningMediumSeconds: number;
	reasoningHighSeconds: number;
	reasoningMaxSeconds: number;
	metaUser: string;
	metaLocale: string;
	temperature: number | null;
	top_p: number | null;
	top_k: number | null;
	min_p: number | null;
	max_tokens: number | null;
	repeat_penalty: number | null;
	presence_penalty: number | null;
	frequency_penalty: number | null;
	seed: number | null;
	// One stop string on each line.
	stop: string;
	// The answer follows this JSON schema. Empty: free text.
	json_schema: string;
	repeat_last_n: number | null;
	dry_multiplier: number | null;
	dry_base: number | null;
	dry_allowed_length: number | null;
	dry_penalty_last_n: number | null;
	xtc_probability: number | null;
	xtc_threshold: number | null;
	typ_p: number | null;
	dynatemp_range: number | null;
	dynatemp_exponent: number | null;
	samplers: string;
	backend_sampling: boolean;
	sendKey: 'enter' | 'ctrl-enter';
	pasteToFile: number;
	maxImageMegapixels: number;
	pdfAsImage: boolean;
	pdfDpi: number;
	liveMarkdown: boolean;
	copyTextAsPlain: boolean;
	thinkingView: ThinkingView;
	// In a Hebrew window: the lines of the thinking in Hebrew, where the dictionary knows them.
	thinkingHebrew: boolean;
	stats: StatsMode;
	statsOnAll: boolean;
	autoScroll: boolean;
	fullHeight: boolean;
	userMarkdown: boolean;
	continueButton: boolean;
	thinkingMarkdown: boolean;
	showSystem: boolean;
	titleMode: 'first-line' | 'helper';
	// What the helper model is asked for. Empty uses the text of the program.
	titleTemplate: string;
	// A conversation that fills this share of the context is summarized by itself (compaction.ts). The last steps stay word for
	// word, up to this many. An empty prompt uses the text of the program.
	autoCompact: boolean;
	compactPercent: number;
	compactKeep: number;
	compactPrompt: string;
	rawOutput: boolean;
	preEncode: boolean;
	excludeReasoning: boolean;
	rawSwitch: boolean;
	customJson: string;
	tabs: boolean;
}

export const chatDefaults: ChatSettings = {
	systemPrompt: '',
	reasoning: 'model',
	reasoningUnit: 'tokens',
	reasoningLow: 512,
	reasoningMedium: 2048,
	reasoningHigh: 8192,
	reasoningMax: -1,
	reasoningLowSeconds: 60,
	reasoningMediumSeconds: 300,
	reasoningHighSeconds: 1200,
	reasoningMaxSeconds: -1,
	metaUser: '',
	metaLocale: '',
	temperature: null,
	top_p: null,
	top_k: null,
	min_p: null,
	max_tokens: null,
	repeat_penalty: null,
	presence_penalty: null,
	frequency_penalty: null,
	seed: null,
	stop: '',
	json_schema: '',
	repeat_last_n: null,
	dry_multiplier: null,
	dry_base: null,
	dry_allowed_length: null,
	dry_penalty_last_n: null,
	xtc_probability: null,
	xtc_threshold: null,
	typ_p: null,
	dynatemp_range: null,
	dynatemp_exponent: null,
	samplers: '',
	backend_sampling: false,
	sendKey: 'enter',
	pasteToFile: 2500,
	maxImageMegapixels: 0,
	pdfAsImage: false,
	pdfDpi: 108,
	liveMarkdown: false,
	copyTextAsPlain: false,
	thinkingView: 'line',
	thinkingHebrew: true,
	stats: 'full',
	statsOnAll: false,
	autoScroll: true,
	fullHeight: false,
	userMarkdown: true,
	continueButton: true,
	thinkingMarkdown: true,
	showSystem: false,
	titleMode: 'first-line',
	titleTemplate: '',
	autoCompact: true,
	compactPercent: 80,
	compactKeep: 10,
	compactPrompt: '',
	rawOutput: false,
	preEncode: true,
	excludeReasoning: false,
	rawSwitch: false,
	customJson: '',
	tabs: false
};

// The settings one conversation can change for itself in the inspector.
export const conversationKeys = [
	'systemPrompt',
	'reasoning',
	'max_tokens',
	'stop',
	'json_schema',
	...samplingKeys,
	'backend_sampling',
	'customJson'
] as const satisfies readonly (keyof ChatSettings)[];

export type ConversationKey = (typeof conversationKeys)[number];

function valid(key: keyof ChatSettings, value: unknown): boolean {
	const fallback = chatDefaults[key];
	if (key === 'reasoning') return typeof value === 'string' && value.length > 0 && value.length <= 64;
	if (key === 'reasoningUnit') return value === 'tokens' || value === 'time';
	if (key.startsWith('reasoning')) return typeof value === 'number' && Number.isSafeInteger(value) && value >= -1 && value <= 2_147_483;
	if (key === 'compactPercent') return typeof value === 'number' && Number.isInteger(value) && value >= 10 && value <= 100;
	if (key === 'compactKeep') return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;
	if (key === 'stats') return value === 'hidden' || value === 'short' || value === 'full';
	if (key === 'thinkingView') return (thinkingViews as readonly unknown[]).includes(value);
	if (key === 'sendKey') return value === 'enter' || value === 'ctrl-enter';
	if (key === 'titleMode') return value === 'first-line' || value === 'helper';
	if (fallback === null) return value === null || (typeof value === 'number' && Number.isFinite(value));
	return typeof value === typeof fallback && (typeof value !== 'number' || Number.isFinite(value));
}

// Reads stored values, keeping only known keys with values of the right type.
export function readSettings(stored: unknown, base: ChatSettings = chatDefaults): ChatSettings {
	const result = { ...base };
	if (!stored || typeof stored !== 'object') return result;
	for (const [key, value] of Object.entries(stored)) {
		if (key in chatDefaults && valid(key as keyof ChatSettings, value)) (result as Record<string, unknown>)[key] = value;
	}
	return result;
}

const isSampling = (key: string): key is SamplingKey => (samplingKeys as readonly string[]).includes(key);

// The settings of one conversation: the defaults, then what the conversation changed. sampling: the values of a request, by the
// profile of the conversation and its own changes.
export function effectiveSettings(defaults: ChatSettings, overrides: Record<string, unknown>, sampling: SamplingValues = {}): ChatSettings {
	const own: Record<string, unknown> = {};
	for (const key of conversationKeys) if (!isSampling(key) && key in overrides) own[key] = overrides[key];
	const result = readSettings(own, defaults) as ChatSettings & Record<SamplingKey, unknown>;
	for (const key of samplingKeys) result[key] = (sampling[key] ?? chatDefaults[key]) as never;
	return result;
}

// The old UI kept its chat settings in this browser (localStorage "LlamaUi.config"). Their names, mapped to ours.
// Markdown in user messages and in thinking is not taken: it was off in the old UI by default, and is on by default now (wave UI-8.1).
const oldNames: Record<string, keyof ChatSettings> = {
	systemMessage: 'systemPrompt',
	temperature: 'temperature',
	top_p: 'top_p',
	top_k: 'top_k',
	min_p: 'min_p',
	max_tokens: 'max_tokens',
	repeat_penalty: 'repeat_penalty',
	presence_penalty: 'presence_penalty',
	frequency_penalty: 'frequency_penalty',
	repeat_last_n: 'repeat_last_n',
	dry_multiplier: 'dry_multiplier',
	dry_base: 'dry_base',
	dry_allowed_length: 'dry_allowed_length',
	dry_penalty_last_n: 'dry_penalty_last_n',
	xtc_probability: 'xtc_probability',
	xtc_threshold: 'xtc_threshold',
	typ_p: 'typ_p',
	dynatemp_range: 'dynatemp_range',
	dynatemp_exponent: 'dynatemp_exponent',
	samplers: 'samplers',
	backend_sampling: 'backend_sampling',
	pasteLongTextToFileLen: 'pasteToFile',
	pdfAsImage: 'pdfAsImage',
	maxImageMPixels: 'maxImageMegapixels',
	enableContinueGeneration: 'continueButton',
	showSystemMessage: 'showSystem',
	disableReasoningParsing: 'rawOutput',
	preEncodeConversation: 'preEncode',
	excludeReasoningFromContext: 'excludeReasoning',
	showRawOutputSwitch: 'rawSwitch',
	customJson: 'customJson',
	conversationTabs: 'tabs'
};

// How the title request of the old UI starts when nobody changed it.
const OLD_TITLE_PROMPT = 'Based on the following interaction, generate a short, concise title';

// The old settings that differ from ours, ready to save. Values the old UI stored as text become numbers.
export function importOldSettings(old: Record<string, unknown>): Partial<ChatSettings> {
	const result: Record<string, unknown> = {};
	for (const [name, key] of Object.entries(oldNames)) {
		if (!(name in old)) continue;
		let value = old[name];
		const fallback = chatDefaults[key];
		if ((fallback === null || typeof fallback === 'number') && typeof value === 'string') value = value.trim() === '' ? null : Number(value);
		if (value === undefined || (fallback !== null && value === null)) continue;
		if (valid(key, value) && value !== fallback) result[key] = value;
	}
	if ('sendOnEnter' in old && typeof old.sendOnEnter === 'boolean') result.sendKey = old.sendOnEnter ? 'enter' : 'ctrl-enter';
	if (old.showThoughtInProgress === true) result.thinkingView = 'full';
	if (old.showMessageStats === false) result.stats = 'hidden';
	if (old.disableAutoScroll === true) result.autoScroll = false;
	if (old.titleGenerationUseLLM === true) result.titleMode = 'helper';
	const template = old.titleGenerationPrompt;
	if (typeof template === 'string' && template.trim() && !template.startsWith(OLD_TITLE_PROMPT)) result.titleTemplate = template;
	return result as Partial<ChatSettings>;
}
