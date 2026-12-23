// A voice message in a conversation: a recording as an attached file, with the words that were said.
import type { Attachment } from '$lib/features/chat/types';

// The model reads the names of files, so the name is English in every language of the screen.
export const VOICE_FILE = 'Voice message.wav';

// What was said in the voice messages of a message.
export function spoken(files: readonly Attachment[] | undefined): string {
	return (files ?? []).flatMap((file) => (file.transcript ? [file.transcript] : [])).join('\n\n');
}

// 75 -> "1:15".
export function clock(seconds: number): string {
	const whole = Math.max(0, Math.floor(seconds));
	return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

// Puts dictated words in the text, in place of what is selected, with a space where two words would touch.
export function insertSpeech(text: string, from: number, to: number, words: string): { text: string; caret: number } {
	const before = text.slice(0, from);
	const after = text.slice(to);
	const added = `${before && !/\s$/.test(before) ? ' ' : ''}${words.trim()}`;
	const space = after && !/^[\s.,:;!?)]/.test(after) ? ' ' : '';
	return { text: before + added + space + after, caret: before.length + added.length };
}
