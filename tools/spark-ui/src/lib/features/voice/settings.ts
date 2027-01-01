// Settings > Voice, kept by the manager with the UI preferences under "voice", so every window records the same way.
import type { Locale } from '$lib/i18n';

// auto: a model that hears gets the recording itself. dictate: speech always becomes text in the message box.
export type VoiceMode = 'auto' | 'dictate';

export interface VoiceSettings {
	mode: VoiceMode;
	// The device id of the browser. Empty: the default of Windows.
	microphone: string;
	// The send button is a microphone while the message box is empty.
	micButton: boolean;
	// Two letters, or "auto" to let the model find the language.
	language: string;
	// The speech model for Hebrew, and the one for every other language.
	hebrewModel: string;
	otherModel: string;
	// A model that knows only English. Empty: English has the one of every other language.
	englishModel: string;
	// The words under a voice message.
	transcripts: boolean;
	boost: boolean;
	noise: boolean;
	echo: boolean;
	gain: boolean;
}

export const HEBREW_MODEL = 'ivrit-zipformer';
export const OTHER_MODEL = 'whisper-base';

// The languages that Whisper knows best. Their names come from the browser, in the language of the window.
export const speechLanguages = ['ar', 'cs', 'da', 'de', 'el', 'en', 'es', 'fa', 'fi', 'fr', 'he', 'hi', 'hu', 'it', 'ja', 'ko', 'nl', 'no', 'pl', 'pt', 'ro', 'ru', 'sv', 'tr', 'uk', 'vi', 'yi', 'zh'] as const;

export function voiceDefaults(locale: Locale): VoiceSettings {
	return {
		mode: 'dictate',
		microphone: '',
		micButton: true,
		language: locale,
		hebrewModel: HEBREW_MODEL,
		otherModel: OTHER_MODEL,
		englishModel: '',
		transcripts: true,
		boost: true,
		noise: false,
		echo: false,
		gain: false
	};
}

function stored(value: unknown): Partial<Record<keyof VoiceSettings, unknown>> {
	return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

// The stored value, with every missing or broken field at its default. Another window may have written anything.
export function readVoice(value: unknown, locale: Locale): VoiceSettings {
	const saved = stored(value);
	const result = voiceDefaults(locale);
	for (const key of ['micButton', 'transcripts', 'boost', 'noise', 'echo', 'gain'] as const) if (typeof saved[key] === 'boolean') result[key] = saved[key];
	for (const key of ['microphone', 'hebrewModel', 'otherModel', 'englishModel'] as const) if (typeof saved[key] === 'string') result[key] = saved[key];
	if (saved.mode === 'auto' || saved.mode === 'dictate') result.mode = saved.mode;
	if (saved.language === 'auto' || speechLanguages.some((language) => language === saved.language)) result.language = saved.language as string;
	return result;
}

// Only what differs from the defaults is stored, so a better default reaches everyone who did not choose.
export function storedVoice(current: VoiceSettings, patch: Partial<VoiceSettings>, locale: Locale): Partial<VoiceSettings> | null {
	const next = { ...current, ...patch };
	const defaults = voiceDefaults(locale);
	const kept = Object.fromEntries((Object.keys(defaults) as (keyof VoiceSettings)[]).filter((key) => next[key] !== defaults[key]).map((key) => [key, next[key]]));
	return Object.keys(kept).length ? kept : null;
}

// The language decides the model, so nobody can choose a model that does not know the language.
export function speechModel(settings: VoiceSettings): string {
	if (settings.language === 'he') return settings.hebrewModel;
	return (settings.language === 'en' && settings.englishModel) || settings.otherModel;
}

// The model for the language that is spoken now. One that knows only English leaves the model of the other languages as it was.
export function chooseModel(settings: VoiceSettings, model: { id: string; languages: readonly string[] }): Partial<VoiceSettings> {
	if (settings.language === 'he') return { hebrewModel: model.id };
	return model.languages.length ? { englishModel: model.id } : { otherModel: model.id, englishModel: '' };
}

export const knowsLanguage = (model: { languages: readonly string[] }, language: string): boolean => !model.languages.length || model.languages.includes(language);
