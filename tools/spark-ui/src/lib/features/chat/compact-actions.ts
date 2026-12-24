import { goto } from '$app/navigation';
import { useToast } from '$lib/design-system/toast.svelte';
import { formatTokens } from '$lib/format';
import type { MessageKey } from '$lib/i18n';
import { useI18n } from '$lib/state/ui-scope';
import { useChat, type CompactResult } from './chat.svelte';

// The actions of the summary of a conversation, with what they say to the user: from its menu and from the note in it.
export function useCompact() {
	const chat = useChat();
	const i18n = useI18n();
	const toast = useToast();
	const text = (tokens: number) => formatTokens(i18n.locale, tokens);

	function report(result: CompactResult, done: MessageKey): void {
		if (result.kind === 'done') toast.show(i18n.t(done, { before: text(result.before), after: text(result.after) }));
		else if (result.kind === 'busy') toast.show(i18n.t('compact.busy'), { tone: 'error' });
		else if (result.kind === 'short') toast.show(i18n.t('compact.short', { covered: text(result.covered), least: text(result.least) }));
		else if (result.kind === 'small') toast.show(i18n.t(done === 'compact.done' ? 'compact.small' : 'compact.smallAgain', { before: text(result.before), after: text(result.after) }));
		else if (result.kind === 'stopped') toast.show(i18n.t('compact.stopped'));
		else if (result.kind === 'failed') toast.show(i18n.t('compact.failed', { error: result.reason ? i18n.t(result.reason === 'cut' ? 'compact.cut' : 'compact.empty') : result.error }), { tone: 'error' });
		// Without a model the list of models is open already, and says why.
	}

	return {
		async now(id: string): Promise<void> {
			// The conversation opens, as its line shows how far the summary is and has the button that stops it.
			if (chat.current?.id !== id) await goto(`#/chat/${id}`);
			report(await chat.compactNow(id), 'compact.done');
		},
		async again(message: string): Promise<void> {
			report(await chat.compactAgain(message), 'compact.doneAgain');
		},
		undo(message: string): void {
			chat.undoCompact(message);
			toast.show(i18n.t('compact.undone'));
		}
	};
}
