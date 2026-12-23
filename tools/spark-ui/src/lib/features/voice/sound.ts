// The samples of a recording: how loud it is, making quiet speech louder, and the WAV file that the models read.

// Speech recognition and the models that hear read one channel at this rate.
export const VOICE_RATE = 16_000;
const WINDOW = VOICE_RATE / 20;
const SILENCE = 0.0015;
const CLEAR_SPEECH = 0.12;
export const MOST_BOOST = 8;

export function levelOf(samples: Float32Array): number {
	let sum = 0;
	for (const value of samples) sum += value * value;
	return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

// The loudest moment of 50 ms. A click of the mouse is shorter, so it does not count as speech.
export function loudest(samples: Float32Array): number {
	let result = 0;
	for (let at = 0; at < samples.length; at += WINDOW) result = Math.max(result, levelOf(samples.subarray(at, at + WINDOW)));
	return result;
}

export function isSilent(samples: Float32Array): boolean {
	return loudest(samples) < SILENCE;
}

// Makes quiet speech up to 8 times louder. Clear speech stays as it is.
export function boosted(samples: Float32Array): Float32Array {
	const speech = loudest(samples);
	let peak = 0;
	for (const value of samples) peak = Math.max(peak, Math.abs(value));
	if (!speech || !peak) return samples;
	const factor = Math.min(MOST_BOOST, CLEAR_SPEECH / speech, 0.98 / peak);
	return factor > 1 ? samples.map((value) => value * factor) : samples;
}

// One channel of 16 bits at 16000 Hz.
export function wavOf(samples: Float32Array): Blob {
	const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
	const text = (at: number, value: string) => [...value].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)));
	text(0, 'RIFF');
	view.setUint32(4, 36 + samples.length * 2, true);
	text(8, 'WAVEfmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, VOICE_RATE, true);
	view.setUint32(28, VOICE_RATE * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	text(36, 'data');
	view.setUint32(40, samples.length * 2, true);
	samples.forEach((value, index) => view.setInt16(44 + index * 2, Math.round(Math.max(-1, Math.min(1, value)) * 0x7fff), true));
	return new Blob([view], { type: 'audio/wav' });
}
