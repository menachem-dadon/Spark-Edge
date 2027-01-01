<script lang="ts">
	import { tick } from 'svelte';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import BrandMark from '$lib/design-system/components/BrandMark.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Late from '$lib/design-system/components/Late.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { layerOpen } from '$lib/design-system/frame';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useChat } from '$lib/features/chat/chat.svelte';
	import Composer from '$lib/features/chat/Composer.svelte';
	import { focusComposer } from '$lib/features/chat/focus';
	import MessageList from '$lib/features/chat/MessageList.svelte';
	import { useModelAbilities } from '$lib/features/chat/model-abilities.svelte';
	import LoadFill from '$lib/features/chat/LoadFill.svelte';
	import ModelPicker from '$lib/features/chat/ModelPicker.svelte';
	import { forChat } from '$lib/features/models/model-info';
	import { desktop } from '$lib/platform/desktop';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	// The small window of a quick question (wave UI-10): it opens over any program with a shortcut. The question and its answer
	// are an ordinary conversation, which can go on in the main window.
	const IDLE_MS = 5 * 60_000;
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();
	const abilities = useModelAbilities(chat, live);
	let composer = $state<ReturnType<typeof Composer> | null>(null);
	let hidden = $state(false);

	const settings = $derived(chat.settings);
	const drafted = $derived(chat.draftText.trim() !== '' || chat.draftFiles.length > 0);
	const running = $derived(Object.keys(chat.running).length > 0);
	const none = $derived(live.library !== null && !live.library.models.some((model) => model.available && forChat(model)));

	// An empty window goes away when the user turns to another program. One with a text or an answer stays over it.
	$effect(() => desktop.send(drafted || chat.current ? 'quick:keep:on' : 'quick:keep:off'));

	// The window says each time it shows up.
	$effect(() => {
		const focus = () => void focusComposer();
		addEventListener('spark-edge-visible', focus);
		return () => removeEventListener('spark-edge-visible', focus);
	});

	// Hidden and with nothing to lose, the window gives its memory back.
	$effect(() => {
		if (!hidden || running || drafted) return;
		const timer = setTimeout(() => desktop.send('quick:end'), IDLE_MS);
		return () => clearTimeout(timer);
	});

	// Every other screen opens in the main window. In a browser there is only one window, so it opens here.
	beforeNavigate((navigation) => {
		const target = navigation.to;
		if (!desktop.native || !target || target.route.id === '/quick') return;
		navigation.cancel();
		desktop.send(`quick:open:#/${target.url.hash.replace(/^#\/?/, '')}`);
	});
	afterNavigate(() => focusComposer());

	$effect(() => {
		const error = chat.error;
		if (error?.kind !== 'save') return;
		toast.show(i18n.t('chat.saveFailed', { error: error.message }), { tone: 'error' });
		chat.error = null;
	});

	function startNew() {
		chat.startNew();
		focusComposer();
	}

	function openApp() {
		void goto(chat.current ? `#/chat/${chat.current.id}` : '#/chat');
		// The conversation goes on there, and the next question starts empty.
		if (desktop.native) chat.startNew();
	}

	// A menu, a dialog or the message box takes Esc for itself first. The layer is gone when the key arrives here, so it is
	// looked for before.
	let layer = false;
	function beforeKey(event: KeyboardEvent) {
		if (event.key === 'Escape') layer = layerOpen('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');
	}
	function keydown(event: KeyboardEvent) {
		if (event.defaultPrevented) return;
		if (event.key === 'Escape' && !layer) {
			event.preventDefault();
			desktop.send('window:close');
		} else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.code === 'KeyN') {
			event.preventDefault();
			startNew();
		}
	}

	const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;
	function drop(event: DragEvent) {
		if (!hasFiles(event)) return;
		event.preventDefault();
		void composer?.addFiles([...(event.dataTransfer?.files ?? [])]);
	}
</script>

<svelte:window onkeydowncapture={beforeKey} onkeydown={keydown} />
<svelte:document onvisibilitychange={() => (hidden = document.hidden)} />

<!-- The message box has its own button to choose files, so a drop is only a mouse shortcut. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<main class="quick" data-chat aria-label={i18n.t('quick.title')} ondragover={(event) => hasFiles(event) && event.preventDefault()} ondrop={drop}>
	<header class="quick-head titlebar">
		<BrandMark size={22} />
		<h1><bdi>{chat.current?.name || i18n.t('quick.title')}</bdi></h1>
		<div class="acts">
			<div class={['model', chat.active.state === 'loading' && 'loads']}><LoadFill /><ModelPicker /></div>
			<IconButton icon="compose" size="sm" label={i18n.t('quick.new')} keys="Ctrl+N" disabled={!chat.current} onclick={startNew} />
			<IconButton icon="external" flip size="sm" label={i18n.t('quick.openApp')} onclick={openApp} />
			{#if desktop.native}<IconButton icon="x" size="sm" label={i18n.t('quick.hide')} keys="Esc" onclick={() => desktop.send('window:close')} />{/if}
		</div>
	</header>
	{#if chat.current}
		<MessageList {settings} />
	{:else}
		<div class="start">
			<BrandMark size={72} />
			<h2>{i18n.t('quick.empty')}</h2>
			{#if none}
				<p>{i18n.t('chat.ncNoModel')}</p>
				<LinkButton iconEnd="next" onclick={() => void goto('#/discover')}>{i18n.t('chat.ncToModels')}</LinkButton>
			{:else}
				<p>{i18n.t('quick.hint')}</p>
			{/if}
		</div>
	{/if}
	{#if chat.openFile}
		{@const file = chat.openFile}
		{#await import('$lib/features/chat/FilePanel.svelte') then { default: FilePanel }}<FilePanel {file} covering onClose={() => ((chat.openFile = null), void tick().then(() => focusComposer()))} />{/await}
	{/if}
	<Composer bind:this={composer} {settings} can={abilities.can} reasoning={abilities.info?.reasoning} reasoningProfile={abilities.reasoningProfile} reasoningSaved={abilities.reasoningSaved} contextSize={abilities.info?.contextSize ?? 0} compact />
</main>
<div class="sr-only" role="status">{chat.copied ? i18n.t('chat.copied') : ''}</div>
<Late when={chat.viewer !== null} load={() => import('$lib/features/chat/FullView.svelte')}>{#snippet children({ default: FullView })}<FullView />{/snippet}</Late>
<!-- It loads with the first answer, so it is here also when the server stops in the middle. -->
<Late when={chat.error !== null || Object.keys(chat.running).length > 0} load={() => import('$lib/features/chat/ChatErrorDialog.svelte')}>{#snippet children({ default: ChatErrorDialog })}<ChatErrorDialog />{/snippet}</Late>

<style>
	.quick { height: 100vh; display: flex; flex-direction: column; background: var(--surface); }
	.quick-head { flex: none; height: var(--title-h); display: flex; align-items: center; gap: 10px; padding-inline: 14px 8px; border-bottom: 1px solid var(--border); background: var(--layer); -webkit-app-region: drag; user-select: none; pointer-events: auto; }
	.quick-head h1 { flex: 1; min-width: 0; display: flex; margin: 0; font-size: 13px; font-weight: 600; white-space: nowrap; }
	/* The name has its own direction, so a long English one is cut at its end. */
	.quick-head h1 bdi { overflow: hidden; text-overflow: ellipsis; }
	.acts { display: flex; align-items: center; gap: 2px; -webkit-app-region: no-drag; }
	.model { position: relative; display: grid; width: 230px; margin-inline-end: 4px; border-radius: 999px; --corner: round; background: var(--btn); }
	.model :global(.model-chip) { position: relative; height: var(--h-s); min-width: 0; background: none; }
	.model :global(.model-chip:hover) { background: var(--btn-hover); }
	.model.loads { --btn-hover: var(--fill-hover); }
	.model :global(.load-fill) { inset: 0; }
	.start { flex: 1; min-height: 0; overflow: auto; display: grid; place-content: center; justify-items: center; text-align: center; padding: 16px; }
	.start h2 { font: 600 20px/1.3 var(--font-display); margin: 10px 0 4px; }
	.start p { color: var(--text-2); font-size: 13px; margin: 0 0 8px; }
	/* A file covers the whole small window, under its head. */
	.quick > :global(.side-panel) { position: fixed; inset: var(--title-h) 0 0; z-index: 6; }
	.quick :global(.msgs) { padding: 16px 16px 8px; }
	@media (max-width: 560px) { .model { width: 170px; } }
	@media (max-height: 400px) { .start > :global(.brand-mark) { display: none; } }
</style>
