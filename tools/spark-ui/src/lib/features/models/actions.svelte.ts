// Actions on a library model that several screens share: they call the manager and tell the result in a toast.
import { goto } from '$app/navigation';
import { api } from '$lib/api/client';
import type { LibraryModel, LibraryState } from '$lib/api/types';
import { describeError, errorText } from '$lib/api/errors';
import { useToast } from '$lib/design-system/toast.svelte';
import { useChat } from '$lib/features/chat/chat.svelte';
import { useShell } from '$lib/features/shell/shell.svelte';
import { formatBytes } from '$lib/format';
import type { MessageKey } from '$lib/i18n';
import { useLive } from '$lib/state/live.svelte';
import { useI18n } from '$lib/state/ui-scope';
import { libraryFit, type FitProblem } from './fit';
import { memoryWords } from './fit-words';
import { holdsFile, showInLibrary } from './kinds';
import { fileNameOf } from './model-names';
import { isLoaded, runtimeStatus } from './model-info';
import { swapQuestion, useSwapAsk } from './swap.svelte';

export interface ModelActions {
	error(error: unknown): void;
	load(model: LibraryModel): Promise<boolean>;
	unload(model: Pick<LibraryModel, 'id'>): Promise<boolean>;
	// Ends what this window asked of the model, and unloads it. A model that still loads stops loading.
	stopAndUnload(id: string): Promise<boolean>;
	reload(model: LibraryModel): Promise<boolean>;
	// After crashes: a careful load, or a load with the last settings that worked.
	recover(model: LibraryModel, how: 'careful' | 'known-good'): Promise<boolean>;
	favorite(model: LibraryModel, value: boolean): Promise<void>;
	rename(model: LibraryModel, name: string): Promise<boolean>;
	remove(model: LibraryModel): Promise<boolean>;
	// Deletes the files of the model from the drive, after a question. False when nothing was deleted.
	deleteForever(model: LibraryModel): Promise<boolean>;
	// Starts a download and goes to the downloads. Of a version that does not fit this computer it asks first.
	download(url: string, extra?: string[], file?: { name: string; bytes: number; fits: boolean }): Promise<boolean>;
	// Opens the library at this model.
	show(model: LibraryModel): void;
	reveal(path: string): Promise<void>;
	copyPath(path: string): Promise<void>;
	locate(model: LibraryModel): Promise<void>;
	// Looks again for the parts of a model (sight, hearing, faster writing) that came out after the last search.
	findParts(model: LibraryModel): Promise<void>;
	// replace: the screen that asked for it leaves the history.
	chat(model: LibraryModel, replace?: boolean): void;
}

// Call while a component starts, as it reads the toast, the language and the live state of the page.
export function useModelActions(): ModelActions {
	const toast = useToast();
	const i18n = useI18n();
	const live = useLive();
	const chats = useChat();
	const swap = useSwapAsk();
	const shell = useShell();
	const memory = () => live.metrics?.memory.total_bytes ?? 0;
	const leaving = new Set<string>();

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

	// An explicit choice always swaps: when the other model answers now, the user is asked first. False when the user said no,
	// or chose another model meanwhile.
	async function loadChosen(model: LibraryModel): Promise<boolean> {
		try {
			return await chats.load(model.id);
		} catch (reason) {
			const question = swapQuestion(reason, model.id);
			if (!question || !swap) throw reason;
			if (!(await swap.ask(question))) return false;
			// the answers of this window on that model stop first, so they keep the text written so far
			chats.stopModel(question.busyModel);
			return await chats.load(model.id, true);
		}
	}

	// The answers of this window end at once. An agent, a program or another window that uses the model too is stopped only
	// after a question. False when the user said no.
	async function unloadChosen(id: string): Promise<boolean> {
		chats.unloading = id;
		chats.stopModel(id);
		try {
			await chats.dropLoad(id);
			try {
				await api.unloadModel(id, { wait: true });
			} catch (reason) {
				const question = swapQuestion(reason);
				if (!question || !swap) throw reason;
				if (!(await swap.ask(question))) return false;
				await api.unloadModel(id, { stop: true });
			}
			live.markModel(id, 'unloaded');
			return true;
		} finally {
			if (chats.asked === id) chats.asked = '';
			chats.unloading = '';
		}
	}

	// A model that does not fit this computer loads only after a question that says what will happen.
	async function agreed(model: LibraryModel): Promise<boolean> {
		const fit = libraryFit(model, memory());
		if (!fit.why || !swap) return true;
		const warnings: Record<FitProblem, MessageKey> = { memory: 'fitAsk.load', fixed: 'fitAsk.loadFixed', slow: 'fitAsk.loadSlow' };
		return swap.ask({
			mark: 'fit',
			title: i18n.t('fitAsk.title', { model: model.display_name }),
			text: [`${memoryWords(fit, i18n.locale, i18n.t)}.`, i18n.t(warnings[fit.why])],
			confirm: i18n.t('fitAsk.confirmLoad')
		});
	}

	async function load(model: LibraryModel): Promise<boolean> {
		try {
			if (!(await agreed(model))) return false;
			if (!(await loadChosen(model))) return false;
			toast.say(i18n.t('model.loadStarted', { model: model.display_name }));
			return true;
		} catch (reason) {
			error(reason);
			return false;
		}
	}

	return {
		error,
		load,
		unload: async (model) => {
			// A second press while the model leaves asks for nothing more.
			if (leaving.has(model.id)) return false;
			leaving.add(model.id);
			try {
				return await attempt(async () => {
					await api.unloadModel(model.id);
					// The model is gone when the answer comes. The next live event can be most of a second later.
					live.markModel(model.id, 'unloaded');
					toast.say(i18n.t('page.unloaded'));
				});
			} finally {
				leaving.delete(model.id);
			}
		},
		stopAndUnload: async (id) => {
			const loading = chats.asked === id || runtimeStatus(live.models, id) === 'loading';
			try {
				if (!(await unloadChosen(id))) return false;
				toast.say(i18n.t(loading ? 'page.loadStopped' : 'page.unloaded'));
				return true;
			} catch (reason) {
				error(reason);
				return false;
			}
		},
		// Loading again with the saved settings: unload, then load.
		reload: (model) =>
			attempt(async () => {
				await api.unloadModel(model.id);
				if (!(await loadChosen(model))) return;
				toast.say(i18n.t('model.loadStarted', { model: model.display_name }));
			}),
		recover: (model, how) =>
			attempt(async () => {
				await api.recoverModel(model.id, how);
				toast.say(i18n.t(how === 'careful' ? 'side.carefulStarted' : 'side.knownGoodStarted', { model: model.display_name }));
			}),
		favorite: async (model, value) => {
			await attempt(async () => apply(await api.updateLibrary({ id: model.id, favorite: value })));
		},
		rename: (model, name) =>
			attempt(async () => {
				apply(await api.updateLibrary({ id: model.id, display_name: name }));
				toast.say(i18n.t('model.renamed'));
			}),
		remove: (model) =>
			attempt(async () => {
				apply(await api.removeFromLibrary(model.id));
				// Undo adds the same file again and puts back its name and star. Its settings stay saved by id.
				toast.show(i18n.t('model.removed', { model: model.display_name }), {
					undo: () =>
						void attempt(async () => {
							apply(await api.addToLibrary(model.path));
							const back = await api.updateLibrary({ id: model.id, display_name: model.display_name, favorite: model.favorite });
							apply(back);
							toast.say(i18n.t('model.restored', { model: model.display_name }));
						})
				});
			}),
		deleteForever: async (model) => {
			if (!swap) return false;
			try {
				const plan = await api.getDeletion(model.id);
				const size = formatBytes(i18n.locale, plan.size_bytes);
				const status = runtimeStatus(live.models, model.id);
				const text = [i18n.t('delete.body', { count: plan.files.length, size })];
				if (isLoaded(status) || status === 'loading') text.push(i18n.t('delete.loaded'));
				if (plan.kept.length) text.push(i18n.t('delete.kept'));
				text.push(i18n.t('delete.settings'));
				const yes = await swap.ask({
					mark: 'delete',
					title: i18n.t('delete.title', { model: model.display_name }),
					text,
					files: plan.files.map((file) => file.path),
					confirm: i18n.t('delete.confirm')
				});
				if (!yes) return false;
				const state = await api.deleteModel(model.id);
				apply(state);
				toast.show(i18n.t('delete.done', { model: model.display_name, size: formatBytes(i18n.locale, state.deleted_bytes) }));
				return true;
			} catch (reason) {
				error(reason);
				return false;
			}
		},
		download: async (url, extra = [], file) => {
			try {
				if (file && !file.fits && swap) {
					const yes = await swap.ask({
						mark: 'fit',
						title: i18n.t('fitAsk.title', { model: file.name }),
						text: [i18n.t('fitAsk.download', { size: formatBytes(i18n.locale, file.bytes) })],
						confirm: i18n.t('fitAsk.confirmDownload')
					});
					if (!yes) return false;
				}
				const state = await api.addDownload(url, extra);
				live.apply('downloads', state);
				if (!state.here) {
					toast.say(i18n.t('discover.started'));
					void goto('#/discover/downloads');
					return true;
				}
				// The file is on this computer from an earlier download. The library may have got it back only now.
				const library = await api.getLibrary();
				apply(library);
				const model = library.models.find((item) => holdsFile(item, state.here ?? ''));
				toast.show(i18n.t('discover.here', { model: model?.display_name ?? file?.name ?? fileNameOf(state.here) }));
				if (model && !model.draft_only) showInLibrary(shell, model);
				return true;
			} catch (reason) {
				error(reason);
				return false;
			}
		},
		show: (model) => showInLibrary(shell, model),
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
				toast.say(i18n.t('model.located', { model: model.display_name }));
			});
		},
		// The answer comes with the library when the search ends.
		findParts: async (model) => {
			await attempt(async () => {
				await api.findParts(model.id);
				toast.show(i18n.t('model.partsSearching', { model: model.display_name }));
			});
		},
		// A new conversation with this model, which starts to load now when it is off.
		chat: (model, replace = false) => {
			chats.startNew();
			void goto('#/chat', { replaceState: replace });
			const status = runtimeStatus(live.models, model.id);
			if (isLoaded(status) || status === 'loading') chats.chosen = model.id;
			else void load(model);
		}
	};
}
