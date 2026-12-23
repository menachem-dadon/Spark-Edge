import { isDocx, readProjectFile } from '$lib/features/chat/files';
import type { MessageKey, Params } from '$lib/i18n';
import type { ProjectFileInput } from './types';

const PLAIN = /\.(txt|md|markdown|csv|tsv|log|srt|vtt|tex)$/i;

// The kind of a file in a project, by its name.
export function fileKind(name: string, t: (key: MessageKey) => string): string {
	if (/\.pdf$/i.test(name)) return 'PDF';
	if (isDocx({ name })) return 'Word';
	return t(PLAIN.test(name) ? 'project.kindText' : 'project.kindCode');
}

// Reads the text of files that the user chose. A file that cannot be read is told to the user, and the others go on.
export async function readFiles(files: Iterable<File>, tell: (key: MessageKey, params: Params) => void, take: (file: ProjectFileInput) => Promise<void> | void): Promise<void> {
	for (const file of files) {
		const { name, size } = file;
		try {
			const result = await readProjectFile(file);
			if ('text' in result) await take({ name, size, text: result.text });
			else tell(result.problem === 'empty' ? 'project.fileEmpty' : result.problem === 'tooLarge' ? 'chat.fileTooLarge' : 'project.fileUnreadable', { name });
		} catch (reason) {
			tell('chat.fileFailed', { name, error: reason instanceof Error ? reason.message : String(reason) });
		}
	}
}
