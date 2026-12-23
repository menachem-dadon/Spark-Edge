<script module lang="ts">
	import type { ReasoningProfile } from './reasoning';

	// The thinking choices of each model page, kept between visits to this screen.
	const profiles = new Map<string, ReasoningProfile | undefined>();
</script>

<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { afterNavigate, goto } from '$app/navigation';
	import { api } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { runtimeStatus } from '$lib/features/models/model-info';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { usePreferences } from '$lib/state/preferences.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import ChatErrorDialog from './ChatErrorDialog.svelte';
	import ChatHead from './ChatHead.svelte';
	import { useChat } from './chat.svelte';
	import Composer from './Composer.svelte';
	import ConversationList from './ConversationList.svelte';
	import ConversationTabs from './ConversationTabs.svelte';
	import * as engine from './engine';
	import { composerField, focusComposer, focusListToggle, typesToComposer } from './focus';
	import Inspector from './Inspector.svelte';
	import MessageList from './MessageList.svelte';
	import NewChat from './NewChat.svelte';
	import type { Attachment } from './types';
	import { textOf, turnsOf } from './turns';
	import ViewerSheet from './ViewerSheet.svelte';

	// The chat screen (3.x): the list of conversations, the open conversation or a new one, and its settings.
	interface Props {
		id?: string;
	}

	let { id = '' }: Props = $props();
	const chat = useChat();
	const live = useLive();
	const prefs = usePreferences();
	const shell = useShell();
	const i18n = useI18n();
	const toast = useToast();
	let composer = $state<ReturnType<typeof Composer> | null>(null);
	let dragging = $state(0);
	let attachments = $state<readonly Attachment[]>([]);
	let info = $state<engine.ModelProps | null>(null);
	let reasoningProfile = $state<ReasoningProfile>();
	// The conversation whose name is edited in the list (from the list or from the menu at the top).
	let renaming = $state<string | null>(null);

	const settings = $derived(chat.settings);
	const model = $derived(chat.model);
	const status = $derived(model ? runtimeStatus(live.models, model) : 'unloaded');
	const entry = $derived(live.library?.models.find((item) => item.id === model));
	// Without a model the picture waits in the message box, and the model that is chosen next says what it can take.
	const can = $derived({ vision: info?.vision ?? (!model || Boolean(entry?.mmproj)), audio: info?.audio ?? false, video: info?.vision ?? false });

	// The list opens as the user left it, also after another screen or a new start.
	// In a narrow window (200% zoom) the list and the settings cover the conversation, so they start closed.
	const narrow = new MediaQuery('max-width: 999px');
	// Up to this width the settings of the conversation lie over it, as in the prototype.
	const covering = new MediaQuery('max-width: 1180px');
	$effect(() => {
		const open = prefs.listOpen && !narrow.current;
		untrack(() => (chat.listOpen = open));
	});
	$effect(() => {
		if (narrow.current) untrack(() => (chat.inspectorOpen = false));
	});

	// Only a choice in a wide window is kept: over the conversation the list opens for a moment.
	function toggleList() {
		chat.listOpen = !chat.listOpen;
		if (!narrow.current) void prefs.setListOpen(chat.listOpen);
	}

	// The list, answers to resume and the import from the old UI, once the preferences (with the import flag) arrived.
	$effect(() => {
		if (live.ui) void chat.start();
	});

	// The conversation of the address, or a new one. Only the address moves it: a new conversation gets its
	// address after its first message is sent.
	$effect(() => {
		const wanted = id;
		untrack(() => {
			if (narrow.current) chat.listOpen = false;
			if (!wanted) {
				chat.close();
				return;
			}
			if (chat.current?.id !== wanted) openAddress(wanted);
		});
	});

	// The message box takes the focus when the screen opens, in a new conversation and in another one (8.3.7). The router
	// puts the focus on the page after each move, so this runs after it.
	afterNavigate(() => focusComposer());

	let overlayWas = false;
	let inspectorWas = false;
	$effect(() => {
		const open = chat.inspectorOpen;
		const overlay = covering.current && open;
		untrack(() => {
			const active = document.activeElement;
			if (overlay && !overlayWas) {
				void tick().then(() => {
					if (chat.inspectorOpen && covering.current) document.querySelector<HTMLElement>('.inspector .insp-head button')?.focus({ preventScroll: true });
				});
			} else if (inspectorWas && !open && (!active || active === document.body || active.closest('.inspector, [data-toggle="inspector"]'))) {
				focusComposer(document.querySelector('.inspector'));
			}
			inspectorWas = open;
			overlayWas = overlay;
		});
	});

	const covered = $derived((narrow.current && chat.listOpen) || (covering.current && chat.inspectorOpen));

	// A press on the dim part beside them closes them, and the focus goes to the message box.
	function closeCovers() {
		if (narrow.current) chat.listOpen = false;
		if (covering.current) chat.inspectorOpen = false;
		focusComposer(document.querySelector('.inspector'));
	}

	// A press on an empty part of the conversation, out of the text and the buttons, puts the focus in the message box.
	const EMPTY = '.chat-main, .msgs-wrap, .msgs, .msgs-inner, .spacer, [data-message], .new-chat, .composer-wrap, .composer-inner';
	function emptyPress(event: MouseEvent) {
		if (event.button === 0 && event.target instanceof Element && event.target.matches(EMPTY)) focusComposer();
	}

	function openAddress(wanted: string) {
		void chat.open(wanted).then(
			(found) => {
				if (found || id !== wanted) return;
				toast.show(i18n.t('chat.notFound'), { tone: 'error' });
				void goto('#/chat', { replaceState: true });
			},
			(reason: unknown) => toast.show(i18n.t('chat.openFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' })
		);
	}

	// The name of the conversation in the title bar, after the area.
	$effect(() => {
		shell.detail = chat.current ? chat.current.name || i18n.t('chat.untitled') : i18n.t('chat.new');
		return () => (shell.detail = undefined);
	});

	// What the model can take (pictures, sound), its thinking depths and its context size. A model loaded again is asked
	// again. The last answer stays on the screen until the new one comes, and a question that fails is asked again, so the
	// parts of the message box do not come and go.
	$effect(() => {
		const name = model;
		const loaded = status === 'loaded';
		info = name ? engine.lastProps(name) : null;
		if (!name) return;
		if (loaded) engine.forgetProps(name);
		let timer: ReturnType<typeof setTimeout> | undefined;
		let current = true;
		const ask = async (pause: number) => {
			const value = await engine.modelProps(name);
			if (!current) return;
			info = value;
			if (loaded && !engine.propsKnown(name)) timer = setTimeout(() => void ask(Math.min(pause * 2, 10_000)), pause);
		};
		void ask(500);
		return () => {
			current = false;
			clearTimeout(timer);
		};
	});
	$effect(() => {
		const name = model;
		reasoningProfile = profiles.get(name);
		if (!name) return;
		let current = true;
		void api.getModelProfile(name).then((value) => {
			profiles.set(name, value.profile.chat_reasoning);
			if (current) reasoningProfile = value.profile.chat_reasoning;
		}).catch(() => {});
		return () => (current = false);
	});

	// Saving and importing problems do not stop the work: they show as a message and clear.
	$effect(() => {
		const error = chat.error;
		if (error?.kind === 'save') toast.show(i18n.t('chat.saveFailed', { error: error.message }), { tone: 'error' });
		else if (error?.kind === 'import') toast.show(i18n.t('chat.importFailed', { error: error.message }), { tone: 'error' });
		else return;
		chat.error = null;
	});

	$effect(() => {
		const result = chat.imported;
		if (!result) return;
		chat.imported = null;
		const folder = result.backup;
		const reveal = folder ? { action: { label: i18n.t('chat.importBackupShow'), run: () => void api.reveal(folder) } } : {};
		if (result.failed > 0) toast.show(i18n.t('chat.importPartial', { done: result.conversations, total: result.expectedConversations, failed: result.failed }), { tone: 'error', ...reveal });
		else if (result.messages !== result.expectedMessages) toast.show(i18n.t('chat.importMessagesDiffer', { done: result.messages, total: result.expectedMessages }), { tone: 'error', ...reveal });
		else if (folder) toast.show(i18n.t('chat.importChecked', { count: result.conversations, messages: result.messages }), reveal);
		else if (result.conversations > 0) toast.show(i18n.t('chat.imported', { count: result.conversations }));
	});

	// Shortcuts of the chat (Settings > Keyboard shortcuts). The key codes work with a Hebrew keyboard layout too.
	function keydown(event: KeyboardEvent) {
		if (event.defaultPrevented) return;
		if (covering.current && chat.inspectorOpen && event.key === 'Tab') keepPanelFocus(event);
		// A key that writes a letter, out of every field, writes it in the message box (type-to-focus).
		if (typesToComposer(event)) {
			const field = composerField();
			if (field && document.activeElement !== field) {
				field.setSelectionRange(field.value.length, field.value.length);
				field.focus({ preventScroll: true });
			}
			return;
		}
		if (event.key === 'Escape' && covering.current) closeCover(event);
		if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
		if (!event.shiftKey && event.code === 'BracketRight') {
			event.preventDefault();
			chat.inspectorOpen = !chat.inspectorOpen;
			return;
		}
		if (!event.shiftKey || (event.code !== 'KeyR' && event.code !== 'KeyC')) return;
		const answer = turnsOf(chat.path).findLast((turn) => turn.kind === 'answer');
		// Ctrl+Shift+R also reloads the page in a browser: the chat takes it even without an answer.
		event.preventDefault();
		if (!answer || answer.kind !== 'answer') return;
		if (event.code === 'KeyR') {
			if (chat.current && !chat.isRunning(chat.current.id)) void chat.regenerate(answer.id);
			return;
		}
		navigator.clipboard.writeText(textOf(answer)).then(
			() => chat.markCopied(answer.id),
			() => toast.show(i18n.t('chat.copyFailed'), { tone: 'error' })
		);
	}

	// Esc closes the list or the settings that cover the conversation in a narrow window.
	// An Esc that a part inside took for itself (a search field that clears) is left to it.
	function closeCover(event: KeyboardEvent) {
		if (event.defaultPrevented) return;
		const inside = (selector: string) => event.target instanceof Element && event.target.closest(selector) !== null;
		if (narrow.current && chat.listOpen && inside('.conv-list')) {
			chat.listOpen = false;
			event.preventDefault();
			focusListToggle();
		} else if (chat.inspectorOpen && inside('.inspector, [data-toggle="inspector"]')) {
			chat.inspectorOpen = false;
			event.preventDefault();
		}
	}

	function keepPanelFocus(event: KeyboardEvent) {
		const panel = document.querySelector('.inspector');
		if (!panel?.contains(document.activeElement)) return;
		const focusable = [...panel.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), summary')].filter((element) => element.checkVisibility());
		const first = focusable[0];
		const last = focusable.at(-1);
		if (event.shiftKey ? document.activeElement !== first : document.activeElement !== last) return;
		event.preventDefault();
		(event.shiftKey ? last : first)?.focus();
	}

	function hasFiles(event: DragEvent) {
		return event.dataTransfer?.types.includes('Files') ?? false;
	}

	function dragEnter(event: DragEvent) {
		if (!hasFiles(event)) return;
		event.preventDefault();
		dragging += 1;
	}

	function dragLeave(event: DragEvent) {
		if (!hasFiles(event)) return;
		dragging = Math.max(0, dragging - 1);
	}

	function dragOver(event: DragEvent) {
		if (!hasFiles(event)) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
	}

	function drop(event: DragEvent) {
		if (!hasFiles(event)) return;
		event.preventDefault();
		dragging = 0;
		const files = [...(event.dataTransfer?.files ?? [])];
		if (files.length) void composer?.addFiles(files);
	}
</script>

<svelte:window onkeydown={keydown} />
<div class={['chat', !chat.inspectorOpen && 'insp-closed', !chat.listOpen && 'list-closed']} data-chat>
	<!-- One head over the list, the conversation and its settings, so its buttons keep their place when a side opens. -->
	<ChatHead onRename={(target) => (renaming = target)} onToggleList={toggleList} />
	<ConversationList {renaming} onRename={(target) => (renaming = target)} onRenamed={() => (renaming = null)} />
	<!-- The drop target is the whole conversation; the message box has its own button to choose files. -->
	<!-- A press on an empty part is a mouse shortcut: the keyboard reaches the message box with Ctrl+L or by typing. -->
	<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
	<div class="chat-main" ondragenter={dragEnter} ondragleave={dragLeave} ondragover={dragOver} ondrop={drop} onclick={emptyPress}>
		{#if settings.tabs}<ConversationTabs />{/if}
		{#if chat.current}
			<MessageList {settings} />
		{:else}
			<NewChat {attachments} onSuggest={(text) => composer?.fill(text)} />
		{/if}
		{#if chat.legacyToolsConflict}
			<div class="callout info tools-transition">
				<p role="status">{i18n.t('chat.toolsLegacy')}</p>
				<Button size="sm" onclick={() => void chat.followGlobalTools().catch(() => undefined)}>{i18n.t('chat.toolsUseGlobal')}</Button>
			</div>
		{/if}
		<Composer bind:this={composer} {settings} {can} reasoning={info?.reasoning} {reasoningProfile} contextSize={info?.contextSize ?? 0} onFilesChanged={(files) => (attachments = files)} />
		{#if dragging > 0}
			<div class="drop-overlay" aria-hidden="true">
				<div class="drop-card"><Icon name="upload" /><b>{i18n.t('chat.dropTitle')}</b><span>{i18n.t('chat.dropText')}</span></div>
			</div>
		{/if}
	</div>
	<Inspector {settings} contextSize={info?.contextSize ?? 0} defaults={info?.defaults} covering={covering.current} />
	{#if covered}
		<!-- The keyboard closes the panels with Esc or with their close button. -->
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div class="cover-dim" aria-hidden="true" onclick={closeCovers}></div>
	{/if}
</div>
<div class="sr-only" role="status">{chat.copied ? i18n.t('chat.copied') : ''}</div>
<ViewerSheet />
<ChatErrorDialog />

<style>
	.chat { display: grid; grid-template-columns: var(--list-w) minmax(0, 1fr) var(--insp-w) 0px; grid-template-rows: auto minmax(0, 1fr); height: 100%; transition: grid-template-columns var(--m-panel) var(--ease); }
	.chat.insp-closed { grid-template-columns: var(--list-w) minmax(0, 1fr) 0px 0px; }
	.chat > :global(.chat-head) { grid-column: 1 / -1; }
	.chat.insp-closed :global(.inspector) { border: 0; }
	.chat.list-closed { grid-template-columns: 0px minmax(0, 1fr) var(--insp-w) 0px; }
	.chat.list-closed.insp-closed { grid-template-columns: 0px minmax(0, 1fr) 0px 0px; }
	.chat.list-closed :global(.conv-list) { visibility: hidden; overflow: hidden; border: 0; }
	.tools-transition { margin: 0 16px 8px; align-items: center; }
	.tools-transition p { flex: 1; margin: 0; }
	.chat-main { position: relative; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--surface); }
	.drop-overlay { position: absolute; inset: 8px; z-index: 6; display: grid; place-items: center; border: 2px dashed var(--accent); border-radius: 18px; background: color-mix(in srgb, var(--surface) 88%, transparent); pointer-events: none; }
	.drop-card { display: grid; justify-items: center; gap: 6px; text-align: center; font-size: 13px; color: var(--text-2); }
	.drop-card b { font-size: 16px; color: var(--text); }
	.drop-card :global(svg.i) { width: 28px; height: 28px; color: var(--accent); }
	@media (max-width: 1180px) {
		.chat, .chat.insp-closed { grid-template-columns: var(--list-w) minmax(0, 1fr); position: relative; }
		.chat.list-closed, .chat.list-closed.insp-closed { grid-template-columns: 0px minmax(0, 1fr); }
		/* A side that lies over the conversation starts under the head: its place is the second row of the grid. */
		.chat :global(.inspector) { position: absolute; grid-area: 2 / 1 / 3 / -1; inset-block: 0; inset-inline-end: 0; width: var(--insp-w); z-index: 5; box-shadow: var(--shadow); }
		.chat.insp-closed :global(.inspector) { display: none; }
		.cover-dim { position: absolute; grid-area: 2 / 1 / 3 / -1; inset: 0; z-index: 4; background: color-mix(in srgb, var(--text) 18%, transparent); animation: fade var(--m-fast) var(--ease); }
	}
	@media (max-width: 999px) {
		.chat, .chat.list-closed, .chat.list-closed.insp-closed { grid-template-columns: minmax(0, 1fr); }
		.chat :global(.conv-list) { position: absolute; grid-area: 2 / 1 / 3 / -1; inset-block: 0; inset-inline-start: 0; width: min(var(--list-w), 85%); z-index: 6; background: var(--layer); box-shadow: var(--shadow); }
		.chat.list-closed :global(.conv-list) { display: none; }
		.chat :global(.inspector) { width: min(var(--insp-w), 85%); }
	}
</style>
