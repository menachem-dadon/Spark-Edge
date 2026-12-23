<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { translateParts } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';

	// At the top of a conversation that branched from an answer of another one, with the way back to it.
	interface Props {
		source: string;
	}

	let { source }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const original = $derived(chat.list.find((item) => item.id === source));
</script>

{#if chat.listLoaded}
	<div class="branch-note" role="note">
		<Icon name="branch" />
		{#if original}
			<span class="grow">{#each translateParts(i18n.locale, 'branch.of', { name: original.name || i18n.t('chat.untitled') }) as part, index (index)}{#if part.param}<b><bdi>{part.text}</bdi></b>{:else}{part.text}{/if}{/each}</span>
			<a href="#/chat/{source}">{i18n.t('branch.back')}</a>
		{:else}
			<span class="grow">{i18n.t('branch.gone')}</span>
		{/if}
	</div>
{/if}

<style>
	.branch-note { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border-radius: 12px; background: var(--layer); border: 1px dashed var(--control-border); font-size: 13px; color: var(--text-2); }
	.branch-note :global(svg.i) { width: 16px; height: 16px; color: var(--brand); flex: none; }
	.grow { flex: 1; min-width: 0; overflow-wrap: anywhere; }
	a { flex: none; color: var(--accent); font-weight: 600; text-decoration: none; }
	a:hover { text-decoration: underline; }
</style>
