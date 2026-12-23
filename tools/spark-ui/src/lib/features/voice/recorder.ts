// One recording from the microphone: the browser records it, and at the end it becomes samples at 16000 Hz.
import { levelOf, VOICE_RATE } from './sound';

// denied: Windows or the window does not allow it. none: there is no microphone. busy: another program holds it.
export type MicrophoneProblem = 'denied' | 'none' | 'busy';

export class MicrophoneError extends Error {
	constructor(readonly problem: MicrophoneProblem) {
		super(problem);
		this.name = 'MicrophoneError';
	}
}

export function problemOf(reason: unknown): MicrophoneProblem {
	const name = reason instanceof Error || reason instanceof DOMException ? reason.name : '';
	if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
	return name === 'NotFoundError' || name === 'OverconstrainedError' ? 'none' : 'busy';
}

export interface MicrophoneOptions {
	microphone: string;
	noise: boolean;
	echo: boolean;
	gain: boolean;
}

async function openMicrophone(options: MicrophoneOptions): Promise<MediaStream> {
	const audio: MediaTrackConstraints = { channelCount: 1, noiseSuppression: options.noise, echoCancellation: options.echo, autoGainControl: options.gain };
	if (!navigator.mediaDevices) throw new MicrophoneError('denied');
	try {
		if (!options.microphone) return await navigator.mediaDevices.getUserMedia({ audio });
		try {
			return await navigator.mediaDevices.getUserMedia({ audio: { ...audio, deviceId: { exact: options.microphone } } });
		} catch (reason) {
			// The chosen microphone is not connected now, so the default one records.
			if (problemOf(reason) !== 'none') throw reason;
			return await navigator.mediaDevices.getUserMedia({ audio });
		}
	} catch (reason) {
		throw new MicrophoneError(problemOf(reason));
	}
}

export class Recorder {
	readonly #stream: MediaStream;
	readonly #media: MediaRecorder;
	readonly #context: AudioContext;
	readonly #analyser: AnalyserNode;
	readonly #window: Float32Array<ArrayBuffer>;
	readonly #parts: Blob[] = [];
	readonly #ended: Promise<void>;

	private constructor(stream: MediaStream, onUnplugged: () => void) {
		this.#stream = stream;
		this.#context = new AudioContext();
		this.#analyser = this.#context.createAnalyser();
		// Almost all of the time between two looks, so a short word is not missed.
		this.#analyser.fftSize = 4096;
		this.#window = new Float32Array(this.#analyser.fftSize);
		this.#context.createMediaStreamSource(stream).connect(this.#analyser);
		void this.#context.resume();
		this.#media = new MediaRecorder(stream);
		this.#media.ondataavailable = (event) => {
			if (event.data.size) this.#parts.push(event.data);
		};
		this.#ended = new Promise((resolve) => (this.#media.onstop = () => resolve()));
		// The microphone was pulled out: what was said until then stays.
		stream.getAudioTracks()[0]?.addEventListener('ended', onUnplugged);
		this.#media.start(250);
	}

	static async start(options: MicrophoneOptions, onUnplugged: () => void): Promise<Recorder> {
		const stream = await openMicrophone(options);
		try {
			return new Recorder(stream, onUnplugged);
		} catch {
			for (const track of stream.getTracks()) track.stop();
			throw new MicrophoneError('busy');
		}
	}

	// How loud it is now, 0 to 1.
	level(): number {
		this.#analyser.getFloatTimeDomainData(this.#window);
		return Math.min(1, levelOf(this.#window) * 6);
	}

	async #close(): Promise<void> {
		if (this.#media.state !== 'inactive') this.#media.stop();
		await this.#ended;
		for (const track of this.#stream.getTracks()) track.stop();
		await this.#context.close().catch(() => undefined);
	}

	async stop(): Promise<Float32Array> {
		await this.#close();
		const data = await new Blob(this.#parts, { type: this.#media.mimeType }).arrayBuffer();
		if (!data.byteLength) return new Float32Array();
		// A context at 16000 Hz gives the samples at this rate.
		const sound = await new OfflineAudioContext(1, 1, VOICE_RATE).decodeAudioData(data);
		const result = new Float32Array(sound.length);
		for (let channel = 0; channel < sound.numberOfChannels; channel++) sound.getChannelData(channel).forEach((value, index) => (result[index] = (result[index] ?? 0) + value / sound.numberOfChannels));
		return result;
	}

	async cancel(): Promise<void> {
		await this.#close();
		this.#parts.length = 0;
	}
}

export interface Microphone {
	id: string;
	// Empty until the microphone was allowed once.
	name: string;
}

export async function listMicrophones(): Promise<Microphone[]> {
	const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
	// "default" and "communications" are other names of a device that is in the list too.
	return (devices ?? []).filter((item) => item.kind === 'audioinput' && item.deviceId !== 'default' && item.deviceId !== 'communications').map((item) => ({ id: item.deviceId, name: item.label }));
}

// Opens the microphone for a moment, as this is what makes the names known.
export async function nameMicrophones(): Promise<Microphone[]> {
	const stream = await openMicrophone({ microphone: '', noise: false, echo: false, gain: false });
	const list = await listMicrophones();
	for (const track of stream.getTracks()) track.stop();
	return list;
}
