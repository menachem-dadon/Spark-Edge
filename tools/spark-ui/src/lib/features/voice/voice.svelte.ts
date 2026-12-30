// Speech in the window: the speech models of the manager, the settings, and one recording at a time.
import { getContext, setContext } from 'svelte';
import { api, ApiError } from '$lib/api/client';
import type { VoiceModel } from '$lib/api/types';
import type { Locale, MessageKey } from '$lib/i18n';
import type { LiveState } from '$lib/state/live.svelte';
import { saveUi } from '$lib/state/save-ui';
import { MicrophoneError, Recorder, type MicrophoneProblem } from './recorder';
import { HEBREW_MODEL, OTHER_MODEL, readVoice, speechModel, storedVoice, type VoiceSettings } from './settings';
import { boosted, isSilent, VOICE_RATE, wavOf } from './sound';

// The longest recording, and the longest one that a model that hears gets as sound (the limit of Gemma 4).
export const LONGEST_SECONDS = 5 * 60;
export const MESSAGE_SECONDS = 30;

// silent: nothing was heard, or no words were found in it.
export class SilentError extends Error {}

const microphoneText: Record<MicrophoneProblem, MessageKey> = { denied: 'voice.micDenied', none: 'voice.micNone', busy: 'voice.micBusy' };
const codeText: Record<string, MessageKey> = {
	'voice-unavailable': 'voice.unavailable',
	'voice-missing': 'voice.modelMissing',
	'voice-memory': 'voice.memory',
	'voice-disk': 'voice.disk',
	'voice-hash': 'voice.hash',
	'voice-network': 'voice.network',
	'voice-offline': 'voice.offline',
	'voice-busy': 'voice.busy'
};

export function voiceProblem(reason: unknown): MessageKey {
	if (reason instanceof MicrophoneError) return microphoneText[reason.problem];
	if (reason instanceof SilentError) return 'voice.silent';
	return (reason instanceof ApiError && codeText[reason.code ?? '']) || 'voice.failed';
}

export const downloadProblem = (code: string): MessageKey => codeText[code] ?? 'voice.network';

// limit: the recording is as long as it may be. unplugged: the microphone is gone. failed: the speech model did not load.
export type EndReason = 'limit' | 'unplugged' | 'failed';

// Words for the message box, or a recording for a model that hears.
export type Recorded = { kind: 'text'; text: string; tooLong: boolean } | { kind: 'sound'; sound: Blob; seconds: number; transcript: string };

export class VoiceStore {
	phase = $state<'idle' | 'starting' | 'recording' | 'working'>('idle');
	seconds = $state(0);
	level = $state(0);
	// This recording goes to the model as sound.
	message = $state(false);
	readonly settings: VoiceSettings = $derived.by(() => readVoice(this.live.ui?.values.voice, this.locale()));
	readonly models: readonly VoiceModel[] = $derived.by(() => this.live.voice?.models ?? []);
	readonly available: boolean = $derived.by(() => this.live.voice?.available ?? false);
	// The speech model of the chosen language.
	readonly model: VoiceModel | undefined = $derived.by(() => {
		const find = (id: string) => this.models.find((item) => item.id === id);
		return find(speechModel(this.settings)) ?? find(this.settings.language === 'he' ? HEBREW_MODEL : OTHER_MODEL);
	});
	readonly ready: boolean = $derived(this.available && Boolean(this.model?.installed));
	#recorder: Recorder | null = null;
	#timer: ReturnType<typeof setInterval> | undefined;
	#request: AbortController | null = null;
	// Grows with every recording and every cancel, so what belongs to an older one is dropped.
	#run = 0;

	constructor(
		readonly live: LiveState,
		readonly locale: () => Locale
	) {}

	async save(patch: Partial<VoiceSettings>): Promise<void> {
		await saveUi(this.live, ({ voice }) => ({ voice: storedVoice(readVoice(voice, this.locale()), patch, this.locale()) }));
	}

	async change(action: 'download' | 'cancel' | 'remove', model: string): Promise<void> {
		this.live.apply('voice', await api.changeVoiceModel(action, model));
	}

	// Whether the recording goes to the chat model as it is. Without this it becomes text.
	asMessage(hears: boolean): boolean {
		return hears && this.settings.mode === 'auto';
	}

	// onEnd: the recording has to end now, although nobody pressed the button.
	async start(hears: boolean, onEnd: (why: EndReason, reason?: unknown) => void): Promise<void> {
		if (this.phase !== 'idle') return;
		const run = ++this.#run;
		const { settings, model } = this;
		this.phase = 'starting';
		this.message = this.asMessage(hears);
		this.seconds = this.level = 0;
		try {
			const recorder = await Recorder.start(settings, () => this.#run === run && this.phase === 'recording' && onEnd('unplugged'));
			if (run !== this.#run) return void recorder.cancel();
			this.#recorder = recorder;
			this.phase = 'recording';
		} catch (reason) {
			if (run !== this.#run) return;
			this.phase = 'idle';
			throw reason;
		}
		const started = performance.now();
		const longest = this.ready ? LONGEST_SECONDS : MESSAGE_SECONDS;
		this.#timer = setInterval(() => {
			this.seconds = (performance.now() - started) / 1000;
			// It falls slower than it rises, so the eye can follow.
			this.level = Math.max(this.#recorder?.level() ?? 0, this.level * 0.8);
			if (this.seconds >= longest) onEnd('limit');
		}, 100);
		// The speech model loads while the user speaks, so the words come right after the last one.
		if (this.ready && model && (!this.message || settings.transcripts)) {
			api.prepareVoice(model.id).catch((reason) => {
				if (run === this.#run && !this.message) onEnd('failed', reason);
			});
		}
	}

	// Ends the recording. null: it was canceled meanwhile.
	async finish(): Promise<Recorded | null> {
		const recorder = this.#recorder;
		if (this.phase !== 'recording' || !recorder) return null;
		const run = this.#run;
		const { settings, model, ready } = this;
		this.#quiet();
		this.phase = 'working';
		try {
			const heard = await recorder.stop();
			if (run !== this.#run) return null;
			if (isSilent(heard)) throw new SilentError();
			// Without a speech model the sound is all there is, so it is cut at the limit.
			const message = this.message && (!ready || heard.length <= MESSAGE_SECONDS * VOICE_RATE);
			const cut = message ? heard.subarray(0, MESSAGE_SECONDS * VOICE_RATE) : heard;
			const sound = wavOf(settings.boost ? boosted(cut) : cut);
			let words = '';
			if (!message || (ready && settings.transcripts)) {
				this.#request = new AbortController();
				try {
					words = (await api.transcribe(model?.id ?? '', settings.language === 'auto' ? '' : settings.language, sound, this.#request.signal)).text.trim();
				} catch (reason) {
					// A voice message is whole without its words.
					if (!message && run === this.#run) throw reason;
				}
				if (run !== this.#run) return null;
			}
			if (message) return { kind: 'sound', sound, seconds: cut.length / VOICE_RATE, transcript: words };
			if (!words) throw new SilentError();
			return { kind: 'text', text: words, tooLong: this.message };
		} finally {
			if (run === this.#run) this.phase = 'idle';
		}
	}

	// Drops the recording, also while its words are found.
	cancel(): void {
		this.#run += 1;
		this.#request?.abort();
		void this.#recorder?.cancel();
		this.#quiet();
		this.phase = 'idle';
	}

	#quiet(): void {
		clearInterval(this.#timer);
		this.#recorder = null;
		this.level = 0;
	}
}

const KEY = Symbol('voice');

export function setVoice(store: VoiceStore): VoiceStore {
	return setContext(KEY, store);
}

export function useVoice(): VoiceStore {
	const store = getContext<VoiceStore | undefined>(KEY);
	if (!store) throw new Error('useVoice needs the root layout above it.');
	return store;
}
