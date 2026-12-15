<script lang="ts">
	import { untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { goto } from '$app/navigation';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { runtimeStatus } from '$lib/features/models/model-info';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { readAppearance } from '$lib/state/appearance';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import ChatErrorDialog from './ChatErrorDialog.svelte';
	import ChatHead from './ChatHead.svelte';
	import { useChat } from './chat.svelte';
	import Composer from './Composer.svelte';
	import ConversationList from './ConversationList.svelte';
	import ConversationTabs from './ConversationTabs.svelte';
	import * as engine from './engine';
	import Inspector from './Inspector.svelte';
	import MessageList from './MessageList.svelte';
	import NewChat from './NewChat.svelte';
	import { textOf, turnsOf } from './turns';
	import ViewerSheet from './ViewerSheet.svelte';

	// The chat screen (3.x): the list of conversations, the open conversation or a new one, and its settings.
	interface Props {
		id?: string;
	}

	let { id = '' }: Props = $props();
	const chat = useChat();
	const live = useLive();
	const shell = useShell();
	const i18n = useI18n();
	const toast = useToast();
	let composer = $state<ReturnType<typeof Composer> | null>(null);
	let dragging = $state(0);
	let info = $state<engine.ModelProps | null>(null);
	// The conversation whose name is edited in the list (from the list or from the menu at the top).
	let renaming = $state<string | null>(null);

	const settings = $derived(chat.settings);
	const model = $derived(chat.model);
	const status = $derived(model ? runtimeStatus(live.models, model) : 'unloaded');
	const entry = $derived(live.library?.models.find((item) => item.id === model));
	const can = $derived({ vision: info?.vision ?? Boolean(entry?.mmproj), audio: info?.audio ?? false, video: info?.vision ?? false });

	// "Always open" opens the list again each time the chat screen opens. Otherwise it waits for its button.
	// In a narrow window (200% zoom) the list and the settings cover the conversation, so they start closed.
	const pinned = $derived(readAppearance(live.ui?.values.appearance).sidebarPinned);
	const narrow = new MediaQuery('max-width: 999px');
	// Up to this width the settings of the conversation lie over it, as in the prototype.
	const covering = new MediaQuery('max-width: 1180px');
	$effect(() => {
		const open = pinned && !narrow.current;
		untrack(() => (chat.listOpen = open));
	});
	$effect(() => {
		if (narrow.current) untrack(() => (chat.inspectorOpen = false));
	});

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

	// What the model can take (pictures, sound) and its context size. A model loaded again is asked again.
	$effect(() => {
		const name = model;
		void status;
		info = null;
		if (!name) return;
		if (status === 'loaded') engine.forgetProps(name);
		let current = true;
		void engine.modelProps(name).then((value) => {
			if (current) info = value;
		});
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
		if (result.failed > 0) toast.show(i18n.t('chat.importPartial', { done: result.conversations, total: result.expectedConversations, failed: result.failed }), { tone: 'error' });
		else if (result.conversations > 0) toast.show(i18n.t('chat.imported', { count: result.conversations }));
	});

	// Shortcuts of the chat (Settings > Keyboard shortcuts). The key codes work with a Hebrew keyboard layout too.
	function keydown(event: KeyboardEvent) {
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
			() => toast.show(i18n.t('chat.copied')),
			() => toast.show(i18n.t('chat.copyFailed'), { tone: 'error' })
		);
	}

	// Esc closes the list or the settings that cover the conversation in a narrow window, and focus goes back to their button.
	// An Esc that a part inside took for itself (a search field that clears) is left to it.
	function closeCover(event: KeyboardEvent) {
		if (event.defaultPrevented) return;
		const inside = (selector: string) => event.target instanceof Element && event.target.closest(selector) !== null;
		let toggle: 'list' | 'inspector';
		if (narrow.current && chat.listOpen && inside('.conv-list')) {
			chat.listOpen = false;
			toggle = 'list';
		} else if (chat.inspectorOpen && inside('.inspector')) {
			chat.inspectorOpen = false;
			toggle = 'inspector';
		} else return;
		event.preventDefault();
		document.querySelector<HTMLElement>(`.chat-head [data-toggle="${toggle}"]`)?.focus();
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
	<ConversationList {renaming} onRename={(target) => (renaming = target)} onRenamed={() => (renaming = null)} />
	<!-- The drop target is the whole conversation; the message box has its own button to choose files. -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="chat-main" ondragenter={dragEnter} ondragleave={dragLeave} ondragover={dragOver} ondrop={drop}>
		{#if settings.tabs}<ConversationTabs />{/if}
		<ChatHead onRename={(target) => (renaming = target)} />
		{#if chat.current}
			<MessageList {settings} />
		{:else}
			<NewChat onSuggest={(text) => composer?.fill(text)} />
		{/if}
		<Composer bind:this={composer} {settings} {can} contextSize={info?.contextSize ?? 0} />
		{#if dragging > 0}
			<div class="drop-overlay" aria-hidden="true">
				<div class="drop-card"><Icon name="upload" /><b>{i18n.t('chat.dropTitle')}</b><span>{i18n.t('chat.dropText')}</span></div>
			</div>
		{/if}
	</div>
	<Inspector {settings} contextSize={info?.contextSize ?? 0} />
</div>
<ViewerSheet />
<ChatErrorDialog />

<style>
	.chat { display: grid; grid-template-columns: var(--list-w) minmax(0, 1fr) var(--insp-w) 0px; height: 100%; transition: grid-template-columns var(--m-panel) var(--ease); }
	.chat.insp-closed { grid-template-columns: var(--list-w) minmax(0, 1fr) 0px 0px; }
	.chat.insp-closed :global(.inspector) { border: 0; }
	.chat.list-closed { grid-template-columns: 0px minmax(0, 1fr) var(--insp-w) 0px; }
	.chat.list-closed.insp-closed { grid-template-columns: 0px minmax(0, 1fr) 0px 0px; }
	.chat.list-closed :global(.conv-list) { visibility: hidden; overflow: hidden; border: 0; }
	.chat-main { position: relative; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--surface); }
	.drop-overlay { position: absolute; inset: 8px; z-index: 6; display: grid; place-items: center; border: 2px dashed var(--accent); border-radius: 18px; background: color-mix(in srgb, var(--surface) 88%, transparent); pointer-events: none; }
	.drop-card { display: grid; justify-items: center; gap: 6px; text-align: center; font-size: 13px; color: var(--text-2); }
	.drop-card b { font-size: 16px; color: var(--text); }
	.drop-card :global(svg.i) { width: 28px; height: 28px; color: var(--accent); }
	@media (max-width: 1180px) {
		.chat, .chat.insp-closed { grid-template-columns: var(--list-w) minmax(0, 1fr); position: relative; }
		.chat.list-closed, .chat.list-closed.insp-closed { grid-template-columns: 0px minmax(0, 1fr); }
		.chat :global(.inspector) { position: absolute; inset-block: 0; inset-inline-end: 0; width: var(--insp-w); z-index: 5; box-shadow: var(--shadow); }
		.chat.insp-closed :global(.inspector) { display: none; }
	}
	@media (max-width: 999px) {
		.chat, .chat.list-closed, .chat.list-closed.insp-closed { grid-template-columns: minmax(0, 1fr); }
		.chat :global(.conv-list) { position: absolute; inset-block: 0; inset-inline-start: 0; width: min(var(--list-w), 85%); z-index: 6; background: var(--layer); box-shadow: var(--shadow); }
		.chat.list-closed :global(.conv-list) { display: none; }
		.chat :global(.inspector) { width: min(var(--insp-w), 85%); }
	}
</style>
