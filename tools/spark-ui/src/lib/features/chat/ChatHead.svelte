<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import ConversationMenu from './ConversationMenu.svelte';
	import { focusComposer, menuClosed } from './focus';
	import ModelPicker from './ModelPicker.svelte';

	interface Props {
		onRename: (id: string) => void;
	}

	let { onRename }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const toast = useToast();
	const live = useLive();
	const actions = useModelActions();
	const title = $derived(chat.current ? chat.current.name || i18n.t('chat.untitled') : i18n.t('chat.new'));
	// One button ends what this window writes with the model and takes the model out of memory. It shows only while a model is
	// loaded, and stays until the model is gone.
	const active = $derived(chat.active);
	const loaded = $derived(active.state === 'loaded');
	const unloading = $derived(chat.unloading !== '' && chat.unloading === active.id);
	const writing = $derived(Object.values(chat.running).some((run) => run.model === active.id && !run.watching));
	const model = $derived(live.library?.models.find((entry) => entry.id === active.id)?.display_name ?? active.id);
	const unloadLabel = $derived(i18n.t(unloading ? 'chat.unloading' : writing ? 'chat.stopUnload' : 'chat.unload', { model }));

	async function unload() {
		if (unloading) return;
		// The button goes away with the model, so the focus moves to the message box first.
		focusComposer();
		await actions.stopAndUnload(active.id);
	}
</script>

<div class="chat-head">
	<IconButton icon="sidebar" label={i18n.t('chat.listToggle')} data-toggle="list" pressed={chat.listOpen} onclick={() => (chat.listOpen = !chat.listOpen)} />
	<h1 class="chat-title"><bdi>{title}</bdi></h1>
	<div class="model-actions">
		<ModelPicker />
		{#if loaded}
			<button type="button" class={['eject', unloading && 'busy']} data-action="unload" aria-label={unloadLabel} title={unloadLabel} aria-disabled={unloading} onclick={() => void unload()}><Icon name={unloading ? 'refresh' : 'eject'} /></button>
		{/if}
	</div>
	<IconButton icon="columns" label={i18n.t('chat.compare')} title={i18n.t('chat.compare')} onclick={() => toast.show(i18n.t('cmd.soonToast', { name: i18n.t('chat.compare'), wave: 'UI-11' }))} />
	<IconButton icon="sidebar" flip label={i18n.t('chat.inspector')} data-toggle="inspector" pressed={chat.inspectorOpen} onclick={() => (chat.inspectorOpen = !chat.inspectorOpen)} />
	{#if chat.current}
		{@const current = chat.current}
		<Menu label={i18n.t('chat.more')} onCloseFocus={menuClosed}>
			{#snippet trigger({ props })}<IconButton {...props} icon="dots" label={i18n.t('chat.more')} />{/snippet}
			<ConversationMenu id={current.id} pinned={current.pinned} {onRename} />
		</Menu>
	{:else}
		<IconButton icon="dots" label={i18n.t('chat.more')} disabled />
	{/if}
</div>

<style>
	.chat-head { height: 52px; flex: none; display: flex; align-items: center; gap: 10px; padding-inline: 20px 10px; border-bottom: 1px solid var(--border); }
	.chat-title { flex: 1; min-width: 0; font-size: 15px; font-weight: 600; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; margin: 0; }
	/* One frame for the name of the model and the button that unloads it, with a thin line between them. */
	.model-actions { display: flex; align-items: stretch; min-width: 0; height: 32px; border: 1px solid var(--border); border-radius: 999px; background: var(--layer); }
	.model-actions :global(.model-chip) { min-width: 0; height: 100%; border: 0; background: none; }
	.model-actions:has(.eject) :global(.model-chip) { border-start-end-radius: 0; border-end-end-radius: 0; }
	.model-actions :global(.model-chip:hover), .eject:hover { background: var(--surface-2); }
	.model-actions :global(:focus-visible) { outline-offset: -2px; }
	.eject { flex: none; width: 34px; display: grid; place-items: center; border-inline-start: 1px solid var(--border); border-start-end-radius: 999px; border-end-end-radius: 999px; color: var(--text-2); transition: background var(--m-fast), color var(--m-fast); }
	.eject:hover { color: var(--text); }
	.eject :global(svg.i) { width: 16px; height: 16px; }
	.eject.busy { cursor: default; }
	.eject.busy :global(svg.i) { animation: spin 1s linear infinite; }
	@keyframes spin { to { transform: rotate(360deg); } }
	.model-actions :global(.model-chip bdi) { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	@media (max-width: 700px) {
		.chat-head { gap: 4px; padding-inline: 6px; }
		.model-actions :global(.chip-tag) { display: none; }
	}
</style>
