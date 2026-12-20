// Actions on a library model that several screens share: they call the manager and tell the result in a toast.
import { goto } from '$app/navigation';
import { api } from '$lib/api/client';
import type { LibraryModel, LibraryState } from '$lib/api/types';
import { describeError, errorText } from '$lib/api/errors';
import { useToast } from '$lib/design-system/toast.svelte';
import { useChat } from '$lib/features/chat/chat.svelte';
import { useLive } from '$lib/state/live.svelte';
import { useI18n } from '$lib/state/ui-scope';
import { swapQuestion, useSwapAsk } from './swap.svelte';

export interface ModelActions {
	error(error: unknown): void;
	load(model: LibraryModel): Promise<boolean>;
	unload(model: Pick<LibraryModel, 'id'>): Promise<boolean>;
	reload(model: LibraryModel): Promise<boolean>;
	favorite(model: LibraryModel, value: boolean): Promise<void>;
	rename(model: LibraryModel, name: string): Promise<boolean>;
	remove(model: LibraryModel): Promise<void>;
	reveal(path: string): Promise<void>;
	copyPath(path: string): Promise<void>;
	locate(model: LibraryModel): Promise<void>;
	chat(model: LibraryModel): void;
}

// Call while a component starts, as it reads the toast, the language and the live state of the page.
export function useModelActions(): ModelActions {
	const toast = useToast();
	const i18n = useI18n();
	const live = useLive();
	const chats = useChat();
	const swap = useSwapAsk();

	const error = (reason: unknown) => toast.show(errorText(describeError(reason, i18n.locale)), { tone: 'error' });
	// A library answer applies at once, so the screen does not wait for the next live event.
	const apply = (state: LibraryState) => live.apply('library', state);

	async function attempt(run: () => Promise<unknown>): Promise<boolean> {
		try {
			await run();
			return true;
		} catch (reason) {
			error(reason);
			return false;
		}
	}

	// An explicit choice always swaps: when the other model answers now, the user is asked first. False when the user said no.
	async function loadChosen(model: LibraryModel): Promise<boolean> {
		try {
			await api.loadModel(model.id);
			return true;
		} catch (reason) {
			const question = swapQuestion(reason, model.id);
			if (!question || !swap) throw reason;
			if (!(await swap.ask(question))) return false;
			// the answers of this window on that model stop first, so they keep the text written so far
			for (const [id, running] of Object.entries(chats.running)) if (running.model === question.busyModel) chats.stop(id);
			await api.loadModel(model.id, true);
			return true;
		}
	}

	return {
		error,
		load: async (model) => {
			try {
				if (!(await loadChosen(model))) return false;
				toast.show(i18n.t('model.loadStarted', { model: model.display_name }));
				return true;
			} catch (reason) {
				error(reason);
				return false;
			}
		},
		unload: (model) =>
			attempt(async () => {
				await api.unloadModel(model.id);
				toast.show(i18n.t('page.unloaded'));
			}),
		// Loading again with the saved settings: unload, then load.
		reload: (model) =>
			attempt(async () => {
				await api.unloadModel(model.id);
				if (!(await loadChosen(model))) return;
				toast.show(i18n.t('model.loadStarted', { model: model.display_name }));
			}),
		favorite: async (model, value) => {
			await attempt(async () => apply(await api.updateLibrary({ id: model.id, favorite: value })));
		},
		rename: (model, name) =>
			attempt(async () => {
				apply(await api.updateLibrary({ id: model.id, display_name: name }));
				toast.show(i18n.t('model.renamed'));
			}),
		remove: async (model) => {
			await attempt(async () => {
				apply(await api.removeFromLibrary(model.id));
				// Undo adds the same file again and puts back its name and star. Its settings stay saved by id.
				toast.show(i18n.t('model.removed', { model: model.display_name }), {
					undo: () =>
						void attempt(async () => {
							apply(await api.addToLibrary(model.path));
							const back = await api.updateLibrary({ id: model.id, display_name: model.display_name, favorite: model.favorite });
							apply(back);
							toast.show(i18n.t('model.restored', { model: model.display_name }));
						})
				});
			});
		},
		reveal: async (path) => {
			await attempt(async () => {
				const result = await api.reveal(path);
				if (!result.opened) toast.show(i18n.t('model.revealUnavailable', { path }));
			});
		},
		copyPath: async (path) => {
			try {
				await navigator.clipboard.writeText(path);
				toast.show(i18n.t('model.pathCopied'));
			} catch {
				toast.show(i18n.t('model.revealUnavailable', { path }), { tone: 'error' });
			}
		},
		// A missing file: choose its new place. The library keeps the id, so the settings stay.
		locate: async (model) => {
			await attempt(async () => {
				const chosen = await api.browseModelFile('model');
				if (chosen.cancelled || !chosen.path) return;
				apply(await api.updateLibrary({ id: model.id, path: chosen.path }));
				toast.show(i18n.t('model.located', { model: model.display_name }));
			});
		},
		// A new conversation with this model. Sending the first message loads it when it is off.
		chat: (model) => {
			chats.startNew(model.id);
			void goto('#/chat');
		}
	};
}
