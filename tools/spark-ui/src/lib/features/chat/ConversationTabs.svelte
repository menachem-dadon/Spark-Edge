<script lang="ts">
	import { goto } from '$app/navigation';
	import { tick } from 'svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';

	// Open conversations as tabs above the chat (2.5), up to six. Closing the open tab moves to the one before it.
	const chat = useChat();
	const i18n = useI18n();
	let nav = $state<HTMLElement | null>(null);

	const tabs = $derived(chat.tabs.map((id) => ({ id, name: chat.list.find((item) => item.id === id)?.name ?? (chat.current?.id === id ? chat.current.name : '') })));

	async function close(id: string) {
		const next = chat.closeTab(id);
		if (chat.current?.id === id) await goto(next ? `#/chat/${next}` : '#/chat');
		await tick();
		nav?.querySelector<HTMLElement>('.ctab.on .ct')?.focus();
	}
</script>

{#if tabs.length}
	<nav class="conv-tabs" aria-label={i18n.t('chat.openTabs')} bind:this={nav}>
		{#each tabs as tab (tab.id)}
			{@const on = tab.id === chat.current?.id}
			<div class={['ctab', on && 'on']}>
				<a class="ct" href="#/chat/{tab.id}" aria-current={on ? 'page' : undefined}><bdi>{tab.name || i18n.t('chat.untitled')}</bdi></a>
				{#if tabs.length > 1}<IconButton size="sm" icon="x" label={i18n.t('chat.closeTab', { name: tab.name || i18n.t('chat.untitled') })} onclick={() => void close(tab.id)} />{/if}
			</div>
		{/each}
	</nav>
{/if}

<style>
	.conv-tabs { display: flex; align-items: flex-end; gap: 2px; padding: 6px 12px 0; --list-now: inherit; margin-inline-start: calc(-1 * var(--list-now)); padding-inline-start: calc(12px + var(--list-now)); background: var(--layer); border-bottom: 1px solid var(--border); overflow-x: auto; flex: none; }
	.ctab { display: flex; align-items: center; gap: 2px; max-width: 230px; min-width: 0; height: 34px; padding-inline: 2px 4px; border: 1px solid transparent; border-bottom: 0; border-start-start-radius: 9px; border-start-end-radius: 9px; color: var(--text-2); }
	.ctab.on { background: var(--surface); border-color: var(--border); color: var(--text); height: 35px; margin-bottom: -1px; }
	.ct { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 12.5px; padding: 6px 8px; border-radius: 6px; color: inherit; text-decoration: none; }
	.ct:hover { color: var(--text); }
	.ctab :global(.icon-btn) { width: 24px; height: 24px; }
	.ctab :global(.icon-btn svg.i) { width: 14px; height: 14px; }
</style>
