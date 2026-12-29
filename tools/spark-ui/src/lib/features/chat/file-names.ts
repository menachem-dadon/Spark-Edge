// The names that the app gives to files, and a long paste that becomes one. The code that reads files is in files.ts, which loads
// with the first file.
import { VOICE_FILE } from '$lib/features/voice/message';
import type { MessageKey, Params } from '$lib/i18n';

// The model reads the names of files, so the names that the app gives are English in every language of the screen.
export const pastedName = (count: number) => `Pasted text ${count}.txt`;
export const listingName = (folder: string) => `Files in the folder ${folder}`;

// The name on the screen: the names of the app in its language, and any other name as it is.
export function shownName(name: string, t: (key: MessageKey, params?: Params) => string): string {
	const count = /^Pasted text (\d+)\.txt$/.exec(name)?.[1];
	if (count) return t('chat.pastedName', { count });
	if (name === VOICE_FILE) return t('voice.message');
	const folder = /^Files in the folder (.+)$/.exec(name)?.[1];
	return folder ? t('mention.listing', { name: folder }) : name;
}

// A long paste becomes a text file, so the box stays readable (3.15).
export function pasteAsFile(text: string, limit: number, name: string): File | null {
	if (limit <= 0 || text.length <= limit) return null;
	return new File([text], name, { type: 'text/plain' });
}
