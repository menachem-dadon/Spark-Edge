<script lang="ts">
	import { flushSync, onDestroy, tick, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { dim, glide, springs, type Spring } from '$lib/design-system/motion';
	import { reorder } from '$lib/design-system/reorder';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';

	// Open conversations as tabs above the chat (2.5), up to six. Closing the open tab moves to the one before it. The user puts them
	// in another order with the pointer, or with Alt and an arrow.
	const chat = useChat();
	const toast = useToast();
	const i18n = useI18n();
	let nav = $state<HTMLElement | null>(null);

	const tabs = $derived(chat.tabs.map((id) => ({ id, name: chat.list.find((item) => item.id === id)?.name ?? (chat.current?.id === id ? chat.current.name : '') })));

	const all = () => [...(nav?.children ?? [])] as HTMLElement[];

	// The tabs slide to their new places when one opens, closes or moves.
	let slide: ((spring: Spring) => void) | undefined;
	let idsWere: readonly string[] | undefined;
	$effect.pre(() => {
		const ids = chat.tabs;
		untrack(() => {
			if (idsWere && nav && !slide && ids.join() !== idsWere.join()) slide = glide(all());
			idsWere = ids;
		});
	});
	$effect(() => {
		void chat.tabs;
		slide?.(springs.snappy);
		slide = undefined;
	});

	function move(from: number, to: number) {
		const focused = document.activeElement;
		const name = tabs[from]?.name || i18n.t('chat.untitled');
		chat.moveTab(from, to);
		flushSync();
		// A tab that moved in the page lost the focus.
		if (focused instanceof HTMLElement && nav?.contains(focused)) focused.focus({ preventScroll: true });
		all()[to]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
		toast.say(i18n.t('chat.tabMoved', { name, place: to + 1, count: tabs.length }));
	}
	const drag = reorder({
		axis: 'x',
		items: all,
		view: () => nav,
		onLetGo: (node, velocity) => (slide = glide(all(), { node, velocity })),
		onDone(change) {
			if (change) return move(change.from, change.to);
			slide?.(springs.snappy);
			slide = undefined;
		}
	});
	onDestroy(drag.end);

	function key(event: KeyboardEvent, at: number) {
		if (!event.altKey || event.ctrlKey || event.shiftKey || event.metaKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
		event.preventDefault();
		const to = at + ((event.key === 'ArrowRight') === (document.documentElement.dir !== 'rtl') ? 1 : -1);
		if (to >= 0 && to < tabs.length) move(at, to);
	}

	async function close(id: string) {
		const next = chat.closeTab(id);
		if (chat.current?.id === id) await goto(next ? `#/chat/${next}` : '#/chat');
		await tick();
		nav?.querySelector<HTMLElement>('.ctab.on .ct')?.focus();
	}
</script>

{#if tabs.length}
	<nav class="conv-tabs" aria-label={i18n.t('chat.openTabs')} bind:this={nav}>
		{#each tabs as tab, at (tab.id)}
			{@const on = tab.id === chat.current?.id}
			<!-- The pointer can drag a tab. The keyboard has Alt with an arrow. -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class={['ctab', on && 'on']} in:dim onpointerdown={(event) => tabs.length > 1 && drag.press(event, event.currentTarget)}>
				<a class="ct" href="#/chat/{tab.id}" onkeydown={(event) => key(event, at)} aria-keyshortcuts={tabs.length > 1 ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined} aria-current={on ? 'page' : undefined}><bdi>{tab.name || i18n.t('chat.untitled')}</bdi></a>
				{#if tabs.length > 1}<IconButton size="sm" icon="x" label={i18n.t('chat.closeTab', { name: tab.name || i18n.t('chat.untitled') })} onclick={() => void close(tab.id)} />{/if}
			</div>
		{/each}
	</nav>
{/if}

<style>
	.conv-tabs { display: flex; align-items: flex-end; gap: 2px; padding: 6px 12px 0; --list-now: inherit; margin-inline-start: calc(-1 * var(--list-now)); padding-inline-start: calc(12px + var(--list-now)); background: var(--layer); border-bottom: 1px solid var(--border); overflow-x: auto; flex: none; }
	.ctab { display: flex; align-items: center; gap: 2px; max-width: 230px; min-width: 0; height: 34px; padding-inline: 2px 4px; border: 1px solid transparent; border-bottom: 0; border-start-start-radius: var(--r-s); border-start-end-radius: var(--r-s); color: var(--text-2); }
	.ctab.on { background: var(--surface); border-color: var(--border); color: var(--text); height: 35px; margin-bottom: -1px; }
	.ct { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 13px; padding: 6px 8px; border-radius: var(--r-s); color: inherit; text-decoration: none; }
	.ct:hover { color: var(--text); }
	.ctab :global(.icon-btn) { width: 24px; height: 24px; }
	.ctab :global(.icon-btn svg.i) { width: 14px; height: 14px; }
</style>
