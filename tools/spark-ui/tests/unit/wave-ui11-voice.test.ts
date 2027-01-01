// Wave UI-11, part 5: the settings of speech, the sound of a recording, voice messages in a conversation, and one recording.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '$lib/api/client';
import type { VoiceModel } from '$lib/api/types';
import { transcriptOf } from '$lib/features/chat/compaction';
import { shownName } from '$lib/features/chat/file-names';
import { messagesWith } from '$lib/features/chat/find.svelte';
import { contentOf } from '$lib/features/chat/request';
import { openingWords } from '$lib/features/chat/tree';
import type { ChatMessage } from '$lib/features/chat/types';
import { clock, insertSpeech, spoken, VOICE_FILE } from '$lib/features/voice/message';
import { MicrophoneError, problemOf, Recorder } from '$lib/features/voice/recorder';
import { chooseModel, readVoice, speechModel, storedVoice, voiceDefaults } from '$lib/features/voice/settings';
import { boosted, isSilent, levelOf, loudest, VOICE_RATE, wavOf } from '$lib/features/voice/sound';
import { SilentError, voiceProblem, VoiceStore, type EndReason } from '$lib/features/voice/voice.svelte';
import { translate } from '$lib/i18n';
import { LiveState } from '$lib/state/live.svelte';

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

const tone = (seconds: number, loud: number) => Float32Array.from({ length: Math.round(seconds * VOICE_RATE) }, (_, at) => Math.sin(at / 8) * loud);

describe('the settings of speech', () => {
	it('follow the language of the window until the user chooses', () => {
		expect(readVoice(undefined, 'he')).toEqual(voiceDefaults('he'));
		expect(readVoice(undefined, 'he')).toMatchObject({ language: 'he', mode: 'dictate', micButton: true, transcripts: true, boost: true, noise: false });
		expect(readVoice(undefined, 'en').language).toBe('en');
		expect(readVoice({ language: 'fr' }, 'he').language).toBe('fr');
	});

	it('ignore broken values', () => {
		expect(readVoice({ mode: 'other', language: 'xx', microphone: 5, boost: 'yes', gain: true }, 'he')).toEqual({ ...voiceDefaults('he'), gain: true });
		for (const value of [null, [], 'text', 3]) expect(readVoice(value, 'en')).toEqual(voiceDefaults('en'));
	});

	it('store only what differs from the defaults', () => {
		const current = readVoice({ language: 'fr', noise: true }, 'he');
		expect(storedVoice(current, { mode: 'auto' }, 'he')).toEqual({ mode: 'auto', language: 'fr', noise: true });
		expect(storedVoice(current, { language: 'he', noise: false }, 'he')).toBeNull();
	});

	it('dictate until the user chooses the recording itself, and keep that choice', () => {
		const chosen = storedVoice(readVoice(undefined, 'he'), { mode: 'auto' }, 'he');
		expect(chosen).toEqual({ mode: 'auto' });
		expect(readVoice(chosen, 'he').mode).toBe('auto');
		expect(storedVoice(readVoice(chosen, 'he'), { mode: 'dictate' }, 'he')).toBeNull();
		// Stored by a version where the recording itself was the default.
		expect(readVoice({ mode: 'dictate' }, 'he').mode).toBe('dictate');
	});

	it('choose a model that knows the language', () => {
		const settings = { ...voiceDefaults('he'), otherModel: 'whisper-small' };
		expect(speechModel(settings)).toBe('ivrit-zipformer');
		expect(speechModel({ ...settings, language: 'en' })).toBe('whisper-small');
		expect(speechModel({ ...settings, language: 'auto' })).toBe('whisper-small');
	});

	it('a model that knows only English is for English, and the other languages keep theirs', () => {
		const only = { id: 'only-english', languages: ['en'] };
		const many = { id: 'whisper-tiny', languages: [] };
		const english = { ...voiceDefaults('en'), otherModel: 'whisper-small' };
		const chosen = { ...english, ...chooseModel(english, only) };
		expect(speechModel(chosen)).toBe('only-english');
		for (const language of ['fr', 'auto']) expect(speechModel({ ...chosen, language })).toBe('whisper-small');
		expect(speechModel({ ...chosen, language: 'he' })).toBe('ivrit-zipformer');
		// A model of many languages takes the place of both.
		const back = { ...chosen, ...chooseModel(chosen, many) };
		expect(speechModel(back)).toBe('whisper-tiny');
		expect(speechModel({ ...back, language: 'fr' })).toBe('whisper-tiny');
		expect(chooseModel(voiceDefaults('he'), { id: 'another-hebrew', languages: ['he'] })).toEqual({ hebrewModel: 'another-hebrew' });
	});
});

describe('the sound of a recording', () => {
	it('tells silence and a short click from speech', () => {
		expect(isSilent(new Float32Array(VOICE_RATE))).toBe(true);
		expect(isSilent(new Float32Array())).toBe(true);
		const click = new Float32Array(VOICE_RATE);
		click[500] = 0.03;
		expect(isSilent(click)).toBe(true);
		expect(isSilent(tone(0.5, 0.02))).toBe(false);
	});

	it('makes quiet speech at most 8 times louder and leaves clear speech', () => {
		const quiet = tone(1, 0.004);
		expect(loudest(boosted(quiet)) / loudest(quiet)).toBeCloseTo(8, 3);
		const clear = tone(1, 0.5);
		expect(boosted(clear)).toBe(clear);
		// A loud moment next to quiet speech does not break.
		const mixed = tone(1, 0.05);
		mixed[100] = 0.9;
		expect(Math.max(...boosted(mixed))).toBeLessThanOrEqual(0.981);
		expect(levelOf(boosted(tone(1, 0.05)))).toBeGreaterThan(levelOf(tone(1, 0.05)) * 2);
		expect(boosted(new Float32Array(10))).toEqual(new Float32Array(10));
	});

	it('is written as one channel of 16 bits at 16000 Hz', async () => {
		const file = wavOf(Float32Array.from([0, 1, -1, 2, 0.5]));
		const bytes = await new Promise<ArrayBuffer>((resolve) => {
			const reader = new FileReader();
			reader.onload = () => resolve(reader.result as ArrayBuffer);
			reader.readAsArrayBuffer(file);
		});
		const view = new DataView(bytes);
		const text = (at: number) => String.fromCharCode(...[0, 1, 2, 3].map((index) => view.getUint8(at + index)));
		expect([text(0), text(8), text(12), text(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
		expect([view.getUint32(4, true), view.getUint16(20, true), view.getUint16(22, true), view.getUint32(24, true), view.getUint32(28, true), view.getUint16(34, true), view.getUint32(40, true)]).toEqual([46, 1, 1, 16000, 32000, 16, 10]);
		expect([0, 1, 2, 3, 4].map((at) => view.getInt16(44 + at * 2, true))).toEqual([0, 32767, -32767, 32767, 16384]);
	});
});

describe('dictated words in the message box', () => {
	it('go where the cursor is, with a space where two words would touch', () => {
		expect(insertSpeech('', 0, 0, ' שלום ')).toEqual({ text: 'שלום', caret: 4 });
		expect(insertSpeech('one', 3, 3, 'two')).toEqual({ text: 'one two', caret: 7 });
		expect(insertSpeech('one three', 4, 4, 'two')).toEqual({ text: 'one two three', caret: 7 });
		expect(insertSpeech('one.', 3, 3, 'two')).toEqual({ text: 'one two.', caret: 7 });
		expect(insertSpeech('one old three', 4, 7, 'two')).toEqual({ text: 'one two three', caret: 7 });
	});

	it('show the time', () => {
		expect([0, 9.9, 75, 300].map(clock)).toEqual(['0:00', '0:09', '1:15', '5:00']);
	});
});

const voiced = (content = '', transcript: string | undefined = 'מה השעה'): ChatMessage => ({ id: 'u', parent: null, children: [], role: 'user', content, created_at: 1, extra: [{ type: 'audio', name: VOICE_FILE, mime: 'audio/wav', attachment: 'f1', seconds: 3, ...(transcript ? { transcript } : {}) }] });

describe('a voice message in a conversation', () => {
	const read = async () => 'data:audio/wav;base64,QUJD';

	it('goes as sound to a model that hears, and as words to another', async () => {
		expect(await contentOf(voiced(), read, false, true)).toEqual([{ type: 'input_audio', input_audio: { data: 'QUJD', format: 'wav' } }]);
		expect(await contentOf(voiced(), read, false, false)).toBe('מה השעה');
		expect(await contentOf(voiced('in London'), read, false, false)).toEqual([{ type: 'text', text: 'מה השעה' }, { type: 'text', text: 'in London' }]);
		// Without its words the sound is all there is.
		expect(await contentOf(voiced('', ''), read, false, false)).toEqual([{ type: 'input_audio', input_audio: { data: 'QUJD', format: 'wav' } }]);
	});

	it('names the conversation, is found by the search and is part of a summary', () => {
		expect(openingWords('', voiced().extra)).toBe('מה השעה');
		expect(openingWords('text', voiced().extra)).toBe('text');
		expect(openingWords('', voiced('', '').extra)).toBe(VOICE_FILE);
		expect(openingWords('', undefined)).toBe('');
		expect(messagesWith([voiced()], 'השעה')).toEqual(['u']);
		expect(transcriptOf([voiced()])).toContain('מה השעה');
		expect(spoken([...(voiced().extra ?? []), { type: 'text', name: 'a.txt', text: 'x' }])).toBe('מה השעה');
		expect(shownName(VOICE_FILE, (key, params) => translate('he', key, params))).toBe('הודעה קולית');
	});
});

describe('one recording', () => {
	const row = (id: string, installed = true): VoiceModel => ({ id, name: id, languages: id === 'ivrit-zipformer' ? ['he'] : [], size_bytes: 100, installed, downloading: false, downloaded_bytes: 0, error: '', credit: 'c', license: 'l', page: '' });
	let sound: Float32Array;
	let cancel: ReturnType<typeof vi.fn>;
	let unplug: () => void;

	function store(values: Record<string, unknown> = {}, models = [row('ivrit-zipformer'), row('whisper-base')]) {
		const live = new LiveState(() => ({ addEventListener() {}, close() {}, onopen: null, onerror: null, readyState: 0 }) as never);
		live.apply('ui', { revision: 1, values: { voice: values } });
		live.apply('voice', { available: true, loaded: '', models });
		return new VoiceStore(live, () => 'he');
	}

	beforeEach(() => {
		vi.useFakeTimers();
		sound = tone(3, 0.3);
		cancel = vi.fn(async () => undefined);
		vi.spyOn(Recorder, 'start').mockImplementation(async (_, onUnplugged) => {
			unplug = onUnplugged;
			return { level: () => 0.5, stop: async () => sound, cancel } as unknown as Recorder;
		});
		vi.spyOn(api, 'prepareVoice').mockResolvedValue({ ok: true });
		vi.spyOn(api, 'transcribe').mockResolvedValue({ text: ' שלום ', language: 'he' });
	});

	it('becomes text, with the model of the language', async () => {
		const voice = store();
		const end = vi.fn();
		await voice.start(false, end);
		expect(voice.phase).toBe('recording');
		expect(api.prepareVoice).toHaveBeenCalledWith('ivrit-zipformer');
		vi.advanceTimersByTime(1500);
		expect(voice.seconds).toBeCloseTo(1.5, 1);
		expect(voice.level).toBe(0.5);
		expect(await voice.finish()).toEqual({ kind: 'text', text: 'שלום', tooLong: false });
		expect(vi.mocked(api.transcribe).mock.calls[0]?.slice(0, 2)).toEqual(['ivrit-zipformer', 'he']);
		expect(voice.phase).toBe('idle');
		vi.advanceTimersByTime(400_000);
		expect(end).not.toHaveBeenCalled();
	});

	it('lets Whisper find the language when it is automatic', async () => {
		const voice = store({ language: 'auto' });
		await voice.start(false, vi.fn());
		await voice.finish();
		expect(vi.mocked(api.transcribe).mock.calls[0]?.slice(0, 2)).toEqual(['whisper-base', '']);
	});

	it('goes as sound to a model that hears, with its words', async () => {
		const voice = store({ mode: 'auto' });
		await voice.start(true, vi.fn());
		expect(voice.message).toBe(true);
		const result = await voice.finish();
		expect(result).toMatchObject({ kind: 'sound', seconds: 3, transcript: 'שלום' });
	});

	it('is whole without its words when they fail, are off, or have no model', async () => {
		vi.mocked(api.transcribe).mockRejectedValueOnce(new ApiError(500, 'no', 'voice-failed'));
		for (const voice of [store({ mode: 'auto' }), store({ mode: 'auto', transcripts: false }), store({ mode: 'auto' }, [row('ivrit-zipformer', false)])]) {
			await voice.start(true, vi.fn());
			expect(await voice.finish()).toMatchObject({ kind: 'sound', transcript: '' });
		}
		expect(api.transcribe).toHaveBeenCalledTimes(1);
	});

	it('becomes text when it is too long for a model that hears', async () => {
		sound = tone(31, 0.3);
		const voice = store({ mode: 'auto' });
		await voice.start(true, vi.fn());
		expect(await voice.finish()).toEqual({ kind: 'text', text: 'שלום', tooLong: true });
		// Without a speech model it ends at 30 seconds and stays sound.
		const alone = store({ mode: 'auto' }, []);
		const end = vi.fn();
		await alone.start(true, end);
		vi.advanceTimersByTime(30_200);
		expect(end).toHaveBeenCalledWith('limit');
		expect(await alone.finish()).toMatchObject({ kind: 'sound', seconds: 30 });
	});

	it('becomes text also for a model that hears, until the user chooses the recording itself', async () => {
		const voice = store();
		await voice.start(true, vi.fn());
		expect(voice.message).toBe(false);
		expect(await voice.finish()).toMatchObject({ kind: 'text', tooLong: false });
	});

	it('ends after 5 minutes and when the microphone is gone', async () => {
		const voice = store();
		const end = vi.fn<(why: EndReason) => void>();
		await voice.start(false, end);
		unplug();
		expect(end).toHaveBeenLastCalledWith('unplugged');
		vi.advanceTimersByTime(299_000);
		expect(end).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(1_200);
		expect(end).toHaveBeenLastCalledWith('limit');
	});

	it('says when nothing was heard', async () => {
		const voice = store();
		sound = new Float32Array(VOICE_RATE);
		await voice.start(false, vi.fn());
		await expect(voice.finish()).rejects.toBeInstanceOf(SilentError);
		expect(voice.phase).toBe('idle');
		sound = tone(1, 0.3);
		vi.mocked(api.transcribe).mockResolvedValue({ text: ' ', language: 'he' });
		await voice.start(false, vi.fn());
		await expect(voice.finish()).rejects.toBeInstanceOf(SilentError);
	});

	it('drops a recording that was canceled, also while its words are found', async () => {
		const voice = store();
		await voice.start(false, vi.fn());
		voice.cancel();
		expect(cancel).toHaveBeenCalled();
		expect(await voice.finish()).toBeNull();
		let answer = (_: { text: string; language: string }) => {};
		vi.mocked(api.transcribe).mockReturnValue(new Promise((resolve) => (answer = resolve)));
		await voice.start(false, vi.fn());
		const result = voice.finish();
		await vi.waitFor(() => expect(api.transcribe).toHaveBeenCalled());
		voice.cancel();
		expect(vi.mocked(api.transcribe).mock.calls[0]?.[3]?.aborted).toBe(true);
		answer({ text: 'late', language: 'he' });
		expect(await result).toBeNull();
		expect(voice.phase).toBe('idle');
	});

	it('closes a microphone that opened after the cancel', async () => {
		const voice = store();
		const starting = voice.start(false, vi.fn());
		voice.cancel();
		await starting;
		expect(cancel).toHaveBeenCalled();
		expect(voice.phase).toBe('idle');
	});

	it('tells at once that the speech model did not load', async () => {
		vi.mocked(api.prepareVoice).mockRejectedValue(new ApiError(503, 'no', 'voice-memory'));
		const voice = store();
		const end = vi.fn();
		await voice.start(false, end);
		await vi.waitFor(() => expect(end).toHaveBeenCalled());
		expect(end.mock.calls[0]?.[0]).toBe('failed');
		expect(voiceProblem(end.mock.calls[0]?.[1])).toBe('voice.memory');
	});

	it('explains a microphone that does not open', async () => {
		vi.mocked(Recorder.start).mockRejectedValue(new MicrophoneError('denied'));
		const voice = store();
		await expect(voice.start(false, vi.fn())).rejects.toBeInstanceOf(MicrophoneError);
		expect(voice.phase).toBe('idle');
		const named = (name: string) => Object.assign(new Error(name), { name });
		expect(['NotAllowedError', 'NotFoundError', 'OverconstrainedError', 'NotReadableError'].map((name) => problemOf(named(name)))).toEqual(['denied', 'none', 'none', 'busy']);
		expect(voiceProblem(new MicrophoneError('none'))).toBe('voice.micNone');
		expect(voiceProblem(new Error('x'))).toBe('voice.failed');
	});

	it('uses the default size when the chosen model is not offered any more', () => {
		expect(store({ hebrewModel: 'gone' }).model?.id).toBe('ivrit-zipformer');
		expect(store({ language: 'en', otherModel: 'gone' }).model?.id).toBe('whisper-base');
		expect(store({}, [row('ivrit-zipformer', false)]).ready).toBe(false);
	});
});
