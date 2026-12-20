<script lang="ts">
	import { goto } from '$app/navigation';
	import { tick } from 'svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import ContextMenu from '$lib/design-system/components/ContextMenu.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import type { MessageKey } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import ConversationMenu from './ConversationMenu.svelte';
	import { groupList, highlight, whenLabel, type ListGroup } from './groups';
	import type { ConversationSummary } from './types';

	interface Props {
		onRename: (id: string) => void;
		renaming: string | null;
		onRenamed: () => void;
	}

	let { onRename, renaming, onRenamed }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const toast = useToast();

	const uid = $props.id();
	let searchOpen = $state(false);
	let query = $state('');
	const term = $derived(query.trim());
	let response = $state<{ term: string; items: ConversationSummary[] } | null>(null);
	const results = $derived(searchOpen && response?.term === term ? response.items : null);
	let searchField = $state<HTMLInputElement | null>(null);
	let searchButton = $state<HTMLButtonElement | null>(null);
	let listScroll = $state<HTMLDivElement | null>(null);
	let listPosition = 0;
	let shownTerm = '';
	let renameText = $state('');
	let renameField = $state<HTMLInputElement | null>(null);

	// The time labels move on by themselves (now, then the hour, then yesterday).
	let now = $state(Date.now());
	$effect(() => {
		const timer = setInterval(() => (now = Date.now()), 30_000);
		return () => clearInterval(timer);
	});

	const groups = $derived(groupList(chat.list, now));
	const groupTitle: Record<ListGroup, MessageKey> = { pinned: 'chat.pinned', today: 'chat.today', yesterday: 'chat.yesterday', week: 'chat.week', older: 'chat.older' };
	const words = $derived({ now: i18n.t('chat.now'), yesterday: i18n.t('chat.yesterday') });

	// Search after a short pause in typing. Two letters at least, as in the prototype.
	$effect(() => {
		if (!searchOpen || term.length < 2) return;
		const text = term;
		void chat.live.conversations;
		const request = new AbortController();
		const timer = setTimeout(() => {
			chat
				.search(text, request.signal)
				.then((found) => {
					if (!request.signal.aborted && searchOpen && term === text) response = { term: text, items: found };
				})
				.catch(() => {
					if (!request.signal.aborted && searchOpen && term === text) response = { term: text, items: [] };
				});
		}, 180);
		return () => {
			clearTimeout(timer);
			request.abort();
		};
	});

	$effect(() => {
		if (!chat.listOpen && searchOpen) void closeSearch(false);
	});

	$effect(() => {
		const shown = results === null ? '' : term;
		if (shown && shown !== shownTerm && listScroll) listScroll.scrollTop = 0;
		shownTerm = shown;
	});

	$effect(() => {
		if (!renaming) return;
		renameText = chat.list.find((item) => item.id === renaming)?.name || i18n.t('chat.untitled');
		queueMicrotask(() => renameField?.select());
	});

	async function toggleSearch() {
		if (searchOpen) return closeSearch();
		listPosition = listScroll?.scrollTop ?? 0;
		searchOpen = true;
		await tick();
		searchField?.focus({ preventScroll: true });
	}

	async function clearSearch() {
		query = '';
		response = null;
		await tick();
		if (listScroll) listScroll.scrollTop = listPosition;
		searchField?.focus({ preventScroll: true });
	}

	async function closeSearch(restoreFocus = true) {
		searchOpen = false;
		query = '';
		response = null;
		await tick();
		if (listScroll) listScroll.scrollTop = listPosition;
		if (restoreFocus) searchButton?.focus({ preventScroll: true });
	}

	function searchKey(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !searchOpen || event.defaultPrevented || event.isComposing) return;
		event.preventDefault();
		event.stopPropagation();
		void closeSearch();
	}

	async function saveRename(id: string) {
		const name = renameText.trim();
		onRenamed();
		if (!name || name === chat.list.find((item) => item.id === id)?.name) return;
		try {
			await chat.rename(id, name);
		} catch (reason) {
			toast.show(i18n.t('chat.actionFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
		}
		document.querySelector<HTMLElement>(`[data-conv="${CSS.escape(id)}"]`)?.focus();
	}

	function renameKey(event: KeyboardEvent, id: string) {
		if (event.key === 'Enter') {
			event.preventDefault();
			void saveRename(id);
		} else if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			onRenamed();
			queueMicrotask(() => document.querySelector<HTMLElement>(`[data-conv="${CSS.escape(id)}"]`)?.focus());
		}
	}

	function newChat() {
		chat.startNew();
		void goto('#/chat').then(() => document.querySelector<HTMLElement>('[data-composer]')?.focus());
	}

	const soon = (key: MessageKey, wave: string) => toast.show(i18n.t('cmd.soonToast', { name: i18n.t(key), wave }));

	// The list closes, and the focus goes back to the button that opens it.
	function closeList() {
		chat.listOpen = false;
		document.querySelector<HTMLElement>('.chat-head [data-toggle="list"]')?.focus();
	}
</script>

<!-- Escape closes search from the field, the toggle or any of the results. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<aside class="conv-list" aria-label={i18n.t('chat.list')} onkeydown={searchKey}>
	<div class="conv-top">
		<div class="conv-new">
			<Button variant="primary" icon="plus" onclick={newChat}>{i18n.t('chat.new')}<kbd>{'Ctrl N'}</kbd></Button>
			<IconButton bind:ref={searchButton} icon="search" label={i18n.t(searchOpen ? 'chat.searchClose' : 'chat.search')} aria-expanded={searchOpen} aria-controls={searchOpen ? uid : undefined} onclick={toggleSearch} />
			<!-- Shows only while the list lies over the conversation (a narrow window or 200% zoom). -->
			<IconButton icon="x" class="list-close" label={i18n.t('chat.listClose')} onclick={closeList} />
		</div>
		{#if searchOpen}
			<div class="conv-search" id={uid} role="search">
				<TextField search type="search" placeholder={i18n.t('chat.search')} aria-label={i18n.t('chat.search')} bind:value={query} bind:ref={searchField} oninput={() => (response = null)} />
				{#if query}<IconButton icon="x" size="sm" label={i18n.t('chat.searchClear')} onclick={clearSearch} />{/if}
			</div>
		{/if}
	</div>
	<div class="conv-scroll" bind:this={listScroll}>
		{#if results !== null}
			<div class="sresults" role="region" aria-label={i18n.t('chat.searchResults')}>
				<div class="sres-head"><span>{i18n.t('chat.searchCount', { count: results.length })}</span><span>{i18n.t('chat.searchWhere')}</span></div>
				{#each results as item (item.id)}
					<a class="sres" href="#/chat/{item.id}">
						<span class="t"
							><bdi>{#each highlight(item.name || i18n.t('chat.untitled'), query) as part, index (index)}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</bdi><span class="when"
								>{whenLabel(item.updated_at, now, i18n.locale, words)}</span
							></span
						>
						{#if item.snippet}<span class="snip">{#each highlight(item.snippet, query) as part, index (index)}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</span>{/if}
					</a>
				{/each}
				{#if results.length === 0}<div class="sres-empty">{i18n.t('chat.searchNone', { query: query.trim() })}</div>{/if}
			</div>
		{:else}
			<div class="conv-group">{i18n.t('chat.projects')}</div>
			<button class="conv-proj add" onclick={() => soon('chat.newProject', 'UI-11')}><Icon name="plus" /><span class="t">{i18n.t('chat.newProject')}</span><span class="soon">{i18n.t('chat.soon')}</span></button>
			{#if !chat.listLoaded}
				<p class="list-note">{chat.listError ? i18n.t('chat.listFailed', { error: chat.listError }) : i18n.t('chat.listLoading')}</p>
			{:else if chat.list.length === 0}
				<p class="list-note">{i18n.t('chat.listEmpty')}</p>
			{/if}
			{#each groups as entry (entry.group)}
				<div class="conv-group">{i18n.t(groupTitle[entry.group])}</div>
				{#each entry.items as item (item.id)}
					{#if renaming === item.id}
						<TextField class="conv-rename" aria-label={i18n.t('chat.renameLabel')} bind:value={renameText} bind:ref={renameField} onkeydown={(event: KeyboardEvent) => renameKey(event, item.id)} onblur={() => void saveRename(item.id)} />
					{:else}
						<div class="conv-row">
							<ContextMenu label={i18n.t('chat.moreFor', { name: item.name || i18n.t('chat.untitled') })}>
								{#snippet target({ props })}
									<a {...props} class="conv" href="#/chat/{item.id}" data-conv={item.id} aria-current={chat.current?.id === item.id ? 'true' : undefined}>
										{#if item.pinned}<Icon name="pin" class="pin" />{/if}
										<span class="t"><bdi>{item.name || i18n.t('chat.untitled')}</bdi></span>
										<span class="when">{whenLabel(item.updated_at, now, i18n.locale, words)}</span>
										{#if chat.isRunning(item.id)}<span class="gen-dot run" aria-hidden="true"></span>{/if}
									</a>
								{/snippet}
								<ConversationMenu id={item.id} pinned={item.pinned} {onRename} />
							</ContextMenu>
							<Menu label={i18n.t('chat.moreFor', { name: item.name || i18n.t('chat.untitled') })}>
								{#snippet trigger({ props })}<IconButton {...props} size="sm" icon="dots" class="more" label={i18n.t('chat.moreFor', { name: item.name || i18n.t('chat.untitled') })} />{/snippet}
								<ConversationMenu id={item.id} pinned={item.pinned} {onRename} />
							</Menu>
						</div>
					{/if}
				{/each}
			{/each}
		{/if}
	</div>
	<div class="conv-foot">
		<button onclick={() => soon('chat.prompts', 'UI-11')}><Icon name="book" />{i18n.t('chat.prompts')}<span class="soon">{i18n.t('chat.soon')}</span></button>
		<button onclick={() => soon('chat.bin', 'UI-11')}><Icon name="trash" />{i18n.t('chat.bin')}{#if chat.trashCount > 0}<span class="n">{chat.trashCount}</span>{/if}</button>
	</div>
</aside>

<style>
	.conv-list { display: flex; flex-direction: column; min-height: 0; border-inline-end: 1px solid var(--border); }
	.conv-top { padding: 14px 12px 6px; display: grid; gap: 8px; }
	.conv-top :global(.btn-primary) { justify-content: flex-start; }
	.conv-new { display: flex; align-items: center; gap: 6px; }
	.conv-new :global(.btn-primary) { flex: 1; min-width: 0; }
	.conv-search { position: relative; }
	.conv-search :global(input) { padding-inline-end: 36px; }
	.conv-search :global(input::-webkit-search-cancel-button) { display: none; }
	.conv-search :global(button) { position: absolute; inset-inline-end: 4px; inset-block-start: 50%; translate: 0 -50%; }
	.conv-new :global(.list-close) { display: none; flex: none; }
	@media (max-width: 999px) { .conv-new :global(.list-close) { display: inline-grid; } }
	@media (max-width: 1100px) { .conv-top :global(kbd) { display: none; } }
	.conv-top :global(.btn-primary kbd) { margin-inline-start: auto; background: transparent; color: inherit; border-color: color-mix(in srgb, var(--on-accent) 35%, transparent); }
	.conv-scroll { flex: 1; overflow: auto; padding: 0 8px 16px; }
	.conv-group { font-size: 12px; font-weight: 600; color: var(--text-2); padding: 14px 10px 4px; }
	.conv-row { position: relative; }
	.conv { position: relative; display: flex; align-items: center; gap: 8px; width: 100%; height: 36px; padding-inline: 10px 4px; border-radius: 8px; font-size: 13.5px; text-align: start; color: var(--text); text-decoration: none; }
	.conv:hover, .conv-row:hover .conv { background: var(--fill-hover); }
	.conv[aria-current="true"] { background: var(--fill); font-weight: 600; }
	.conv .t { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.conv .when { font-size: 11.5px; color: var(--text-2); font-weight: 400; }
	.conv :global(svg.pin) { width: 14px; height: 14px; color: var(--text-2); }
	/* A conversation whose answer is still being written: the small working dot, which does not run across the row. */
	.conv .run { width: 7px; height: 7px; }
	.conv-row :global(.more) { position: absolute; inset-inline-end: 3px; top: 3px; opacity: 0; background: var(--fill-hover); }
	.conv-row:hover :global(.more), .conv-row:focus-within :global(.more), .conv-row :global(.more[aria-expanded="true"]) { opacity: 1; }
	.conv-row:hover .when, .conv-row:focus-within .when { visibility: hidden; }
	.conv-row :global(.conv[aria-current="true"] ~ .more) { background: var(--fill); }
	:global(.conv-rename) { height: 34px; margin: 1px 0; font-size: 13.5px; }
	.conv-proj { display: flex; align-items: center; gap: 8px; width: 100%; height: 34px; padding-inline: 10px 8px; border-radius: 8px; font-size: 13.5px; text-align: start; color: var(--text); }
	.conv-proj:hover { background: var(--fill-hover); }
	.conv-proj :global(svg.i) { width: 16px; height: 16px; color: var(--text-2); flex: none; }
	.conv-proj .t { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.conv-proj.add { color: var(--text-2); }
	.conv-proj.add:hover { color: var(--text); }
	.soon { margin-inline-start: auto; font-size: 11px; font-weight: 600; color: var(--text-2); background: var(--surface-2); border-radius: 999px; padding: 1px 8px; }
	.list-note { margin: 8px 10px; font-size: 12.5px; color: var(--text-2); line-height: 1.6; }
	.conv-foot { flex: none; border-top: 1px solid var(--border); padding: 6px 8px 8px; display: grid; gap: 2px; }
	.conv-foot button { display: flex; align-items: center; gap: 8px; height: 32px; padding-inline: 10px 8px; border-radius: 8px; font-size: 13px; color: var(--text-2); }
	.conv-foot button:hover { background: var(--fill-hover); color: var(--text); }
	.conv-foot :global(svg.i) { width: 16px; height: 16px; }
	.conv-foot .n { margin-inline-start: auto; font-size: 11.5px; min-width: 20px; height: 20px; border-radius: 999px; display: inline-grid; place-items: center; background: var(--surface-2); color: var(--text-2); padding-inline: 6px; }
	.sresults { padding-bottom: 8px; }
	.sres-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; color: var(--text-2); padding: 12px 10px 4px; }
	.sres { display: grid; gap: 3px; width: 100%; padding: 8px 10px; border-radius: 8px; text-align: start; color: var(--text); text-decoration: none; }
	.sres:hover { background: var(--fill-hover); }
	.sres .t { display: flex; align-items: center; gap: 8px; font-size: 13.5px; font-weight: 600; min-width: 0; }
	.sres .t bdi { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.sres .when { font-size: 11.5px; color: var(--text-2); font-weight: 400; flex: none; }
	.sres .snip { font-size: 12.5px; color: var(--text-2); line-height: 1.55; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
	.sres-empty { padding: 28px 12px; text-align: center; color: var(--text-2); font-size: 13px; line-height: 1.6; }
	mark { background: var(--accent-soft); color: var(--text); border-radius: 3px; padding-inline: 1px; box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 30%, transparent); }
</style>
