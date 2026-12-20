<script lang="ts">
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import { isLoaded, runtimeStatus } from '$lib/features/models/model-info';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import ConversationMenu from './ConversationMenu.svelte';
	import { menuClosed } from './focus';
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
	const loaded = $derived(isLoaded(runtimeStatus(live.models, chat.model)));
	const busy = $derived(Object.values(chat.running).some((run) => run.model === chat.model));
	let unloading = $state(false);

	async function unload() {
		unloading = true;
		try {
			await actions.unload({ id: chat.model });
		} finally {
			unloading = false;
		}
	}
</script>

<div class="chat-head">
	<IconButton icon="sidebar" label={i18n.t('chat.listToggle')} data-toggle="list" pressed={chat.listOpen} onclick={() => (chat.listOpen = !chat.listOpen)} />
	<h1 class="chat-title"><bdi>{title}</bdi></h1>
	<div class="model-actions">
		<ModelPicker />
		{#if loaded}<IconButton icon="power" size="sm" label={i18n.t('side.unload')} title={i18n.t('side.unload')} disabled={busy || unloading} onclick={() => void unload()} />{/if}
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
	.model-actions { display: flex; align-items: center; min-width: 0; gap: 3px; }
	.model-actions :global(.model-chip) { min-width: 0; }
	.model-actions :global(.model-chip bdi) { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	@media (max-width: 700px) {
		.chat-head { gap: 4px; padding-inline: 6px; }
		.model-actions :global(.chip-tag) { display: none; }
	}
</style>
