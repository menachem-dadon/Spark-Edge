<script lang="ts">
	import BackLink from '$lib/design-system/components/BackLink.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import ConversationMenu from './ConversationMenu.svelte';
	import { focusComposer, menuClosed } from './focus';
	import LoadFill from './LoadFill.svelte';
	import ModelPicker from './ModelPicker.svelte';
	import NameField from './NameField.svelte';
	import { openCompare, openNewChat } from './new-chat';
	import { chatPlaces, wayBack, type ChatPlace } from './places';

	interface Props {
		// The name of the project, when its screen is open.
		project?: string;
		// The prompt library or the recycle bin, when it is open instead of a conversation.
		place?: ChatPlace | null;
		// The head ends with the parts of that screen: its explanation and its button. They come from the screen (Place.svelte).
		placeEnd?: HTMLElement | null;
		// The conversation whose name is edited here, because the list is closed.
		renaming?: string | null;
		onRename: (id: string) => void;
		onRenamed: () => void;
		onToggleList: () => void;
		onToggleSettings: () => void;
	}

	let { project, place = null, placeEnd = $bindable(null), renaming = null, onRename, onRenamed, onToggleList, onToggleSettings }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const live = useLive();
	const shell = useShell();
	const actions = useModelActions();
	const title = $derived(place ? i18n.t(chatPlaces[place].title) : project ? project : chat.compare.open && !chat.current ? i18n.t('chat.compare') : chat.current ? chat.current.name || i18n.t('chat.untitled') : i18n.t('chat.new'));
	const settingsOpen = $derived(chat.inspectorOpen && !place);
	// One button ends what this window writes with the model and takes the model out of memory. While a model loads it is an X
	// that stops the load. It keeps its place when no model is loaded, so the name beside it does not move.
	const active = $derived(chat.active);
	const loaded = $derived(active.state === 'loaded');
	const loading = $derived(active.state === 'loading');
	const unloading = $derived(chat.unloading !== '' && chat.unloading === active.id);
	const writing = $derived(Object.values(chat.running).some((run) => run.model === active.id && !run.watching) || Boolean(chat.compare.open?.sides.some((side) => side.running?.model === active.id)));
	const model = $derived(live.library?.models.find((entry) => entry.id === active.id)?.display_name ?? active.id);
	const unloadLabel = $derived(
		loading ? i18n.t(unloading ? 'chat.loadStopping' : 'chat.stopLoad', { model })
		: loaded ? i18n.t(unloading ? 'chat.unloading' : writing ? 'chat.stopUnload' : 'chat.unload', { model })
		: i18n.t('chat.unloadNone')
	);

	const focusMore = () => document.querySelector<HTMLElement>('.chat-head [data-action="more"]')?.focus();

	// The list of models stands under the name and the unload button together: they look like one part.
	let modelRow = $state<HTMLElement | null>(null);

	async function unload() {
		if (unloading) return;
		// The button turns off with the model, so the focus moves to the message box first.
		focusComposer();
		await actions.stopAndUnload(active.id);
	}
</script>

<div class="chat-head">
	<!-- The buttons of the two side panels stay at the two ends of the row: only their icons change. -->
	<IconButton icon={chat.listOpen ? 'list-open' : 'list-closed'} flip label={i18n.t('chat.listToggle')} tip={i18n.t(chat.listOpen ? 'chat.listClose' : 'chat.listOpen')} data-toggle="list" pressed={chat.listOpen} onclick={onToggleList} />
	{#if !chat.listOpen}<IconButton icon="compose" label={i18n.t('chat.new')} keys="Ctrl+N" data-action="new-chat" onclick={() => openNewChat(chat)} />{/if}
	{#if place}<BackLink href={wayBack(shell.back, chat)} label={i18n.t('chat.goBack')} />{/if}
	{#if renaming && renaming === chat.current?.id}
		<h1 class="chat-title renamed"><NameField id={renaming} class="head-rename" onDone={onRenamed} onLeave={focusMore} /></h1>
	{:else}
		<h1 class={['chat-title one-line', place && 'of-place']} data-tip={title}><bdi>{title}</bdi></h1>
	{/if}
	{#if place}
		<div class="place-end" bind:this={placeEnd}></div>
	{:else}
	<!-- Names of models are English, so this part reads from left to right in every language. -->
	<div bind:this={modelRow} class={['model-actions', loading && 'loads']} dir="ltr">
		<LoadFill />
		<ModelPicker anchor={modelRow} />
		<button type="button" class={['eject', unloading && 'busy']} data-action="unload" aria-label={unloadLabel} data-tip={unloadLabel} disabled={!loaded && !loading} aria-disabled={unloading} onclick={() => void unload()}><Icon name={unloading ? 'refresh' : loading ? 'x' : 'eject'} /></button>
	</div>
	<IconButton icon="columns" label={i18n.t('chat.compare')} data-action="compare" pressed={chat.compare.open !== null} onclick={() => openCompare(chat)} />
	{#if chat.current}
		{@const current = chat.current}
		<Menu label={i18n.t('chat.more')} onCloseFocus={menuClosed}>
			{#snippet trigger({ props })}<IconButton {...props} icon="dots" label={i18n.t('chat.more')} data-action="more" />{/snippet}
			<ConversationMenu id={current.id} pinned={current.pinned} {onRename} />
		</Menu>
	{:else}
		<IconButton icon="dots" label={i18n.t('chat.more')} disabled />
	{/if}
	<IconButton icon={settingsOpen ? 'panel-open' : 'panel-closed'} flip label={i18n.t('chat.inspector')} tip={i18n.t(settingsOpen ? 'chat.inspectorHide' : 'chat.inspectorShow')} data-toggle="inspector" pressed={settingsOpen} onclick={onToggleSettings} />
	{/if}
</div>

<style>
	.chat-head { height: 52px; flex: none; display: flex; align-items: center; gap: 6px; padding-inline: 10px; border-bottom: 1px solid var(--border); background: var(--surface); }
	/* The name of the conversation slides away from this place while the button comes in. */
	.chat-head :global([data-action='new-chat']) { animation: fade var(--m-panel) var(--ease); }
	.chat-title { flex: 1; min-width: 0; font-size: 16px; font-weight: 600; margin: 0; padding-inline-start: 6px; }
	.chat-title.of-place { flex: none; max-width: 60%; padding-inline-start: 0; }
	/* The field stands where the name stood: its text starts at the same place. */
	.renamed { padding-inline-start: 0; }
	.renamed :global(.head-rename) { max-width: 560px; height: var(--h-m); padding-inline: 5px; font-size: 16px; font-weight: 600; }
	.place-end { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; }
	/* One frame for the name of the model and the button that unloads it, with a thin line between them. Its width does not
	   follow the name, so the arrow and the unload button keep their place when a model loads or leaves. */
	.model-actions { position: relative; flex: 0 1 280px; display: flex; align-items: stretch; min-width: 0; height: var(--h-m); margin-inline-end: 4px; border: 1px solid transparent; border-radius: 999px; --corner: round; background: var(--btn); }
	.model-actions :global(:is(.model-chip, .eject)) { position: relative; }
	/* The color of the load shows also through a button that the pointer is on. */
	.loads { --btn-hover: var(--fill-hover); }
	.model-actions :global(.model-chip) { flex: 1; min-width: 0; height: 100%; border: 0; background: none; }
	.model-actions :global(.model-chip) { border-start-end-radius: 0; border-end-end-radius: 0; }
	.model-actions :global(.model-chip:hover), .eject:hover:enabled { background: var(--btn-hover); }
	.model-actions :global(:focus-visible) { outline-offset: -2px; }
	.eject { flex: none; width: 34px; display: grid; place-items: center; border-start-end-radius: 999px; border-end-end-radius: 999px; --corner: round; color: var(--text-2); transition: background var(--m-fast), color var(--m-fast); }
	.eject:hover:enabled { color: var(--text); background: var(--btn-hover); }
	.eject:disabled { cursor: default; }
	.eject:disabled :global(svg.i) { opacity: .4; }
	.eject :global(svg.i) { width: 16px; height: 16px; }
	.eject.busy { cursor: default; }
	.eject.busy :global(svg.i) { animation: spin 1s linear infinite; }
	@keyframes spin { to { transform: rotate(360deg); } }
	@media (max-width: 700px) {
		.chat-head { gap: 4px; padding-inline: 6px; }
		.model-actions { flex-basis: 220px; }
	}
</style>
