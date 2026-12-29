<script lang="ts">
	import { flushSync, onDestroy, untrack } from 'svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import ContextMenu from '$lib/design-system/components/ContextMenu.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Waiting from '$lib/design-system/components/Waiting.svelte';
	import { waits } from '$lib/design-system/waiting.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { listGlide, type ListGlide } from '$lib/design-system/list-glide';
	import { dim } from '$lib/design-system/motion';
	import { reorder } from '$lib/design-system/reorder';
	import { RowWindow, type ListRow } from '$lib/design-system/rows.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import type { MessageKey } from '$lib/i18n';
	import { useProjects } from '$lib/features/projects/projects.svelte';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { usePreferences } from '$lib/state/preferences.svelte';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import ConversationMenu from './ConversationMenu.svelte';
	import { focusListToggle } from './focus';
	import { groupList, whenLabel, type ListGroup } from './groups';
	import { warmMarkdown } from './markdown-library';
	import { openNewChat } from './new-chat';
	import { usePinnedOrder } from './pinned-order';
	import { chatPlaces, type ChatPlace } from './places';
	import type { ConversationSummary } from './types';

	interface Props {
		// The project whose screen is open.
		project: string;
		// The prompt library or the recycle bin, when one of them is open.
		place: ChatPlace | null;
		open: boolean;
		onRename: (id: string) => void;
		renaming: string | null;
		onRenamed: () => void;
	}

	let { project, place, open, onRename, renaming, onRenamed }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const scope = useUiScope();
	const toast = useToast();
	const shell = useShell();
	const projects = useProjects();
	const prefs = usePreferences();
	const pinned = usePinnedOrder();

	let renameText = $state('');
	let renameField = $state<HTMLInputElement | null>(null);

	// The time labels move on by themselves (now, then the hour, then yesterday).
	let now = $state(Date.now());
	$effect(() => {
		if (scope.away) return;
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 30_000);
		return () => clearInterval(timer);
	});

	// One list of titles and conversations, so a conversation that goes to another group keeps its row.
	type Row = ListRow & { group: ListGroup; item: ConversationSummary | null; place: number };
	const rows = $derived.by(() => {
		let place = 0;
		return groupList(chat.list, now, prefs.pinnedOrder).flatMap(({ group, items }): Row[] => [{ key: `group-${group}`, kind: 'title', group, item: null, place: 0 }, ...items.map((item) => ({ key: item.id, kind: 'conversation', group, item, place: ++place }))]);
	});
	const groupTitle: Record<ListGroup, MessageKey> = { pinned: 'chat.pinned', today: 'chat.today', yesterday: 'chat.yesterday', week: 'chat.week', older: 'chat.older' };
	const words = $derived({ now: i18n.t('chat.now'), yesterday: i18n.t('chat.yesterday') });

	$effect(() => {
		if (!renaming) return;
		// Only once: the list can change while the user types.
		renameText = untrack(() => chat.list.find((item) => item.id === renaming)?.name) || i18n.t('chat.untitled');
		queueMicrotask(() => renameField?.select());
	});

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

	// The rows slide to their new places when the list changes (list-glide.ts). What the list starts with is there at once.
	let view = $state<HTMLElement | null>(null);
	const wait = waits(() => !chat.listLoaded && !chat.listError);
	let list = $state<HTMLElement | null>(null);
	let glide: ListGlide | undefined;
	let keysWere: string[] | null = null;
	let moving = $state.raw(false);
	// A hand that changes the order of the pinned conversations needs all of them.
	let ordering = $state.raw(false);
	const part = new RowWindow<Row>({
		name: 'conversations',
		rows: () => rows,
		list: () => list,
		guess: (kind) => (kind === 'title' ? 34 : 36),
		keep: () => [...(renaming ? [renaming] : []), ...(ordering ? pinned.ids() : [])]
	});
	const rowOf = (key: string) => list?.querySelector<HTMLElement>(`:scope > [data-row="${CSS.escape(key)}"]`) ?? null;

	function measure(thrown: { row: HTMLElement; velocity: number } | null = null) {
		if (!view || !list || !open) return;
		glide ??= listGlide(view, list);
		if (thrown) glide.thrown(thrown.row, thrown.velocity);
		glide.before();
		part.hold();
		moving = true;
	}
	$effect.pre(() => {
		const keys = rows.map((row) => row.key);
		untrack(() => {
			if (!moving && keysWere && (keys.length !== keysWere.length || keys.some((key, index) => key !== keysWere![index]))) measure();
		});
	});
	$effect(() => {
		const keys = rows.map((row) => row.key);
		const ready = chat.listLoaded;
		untrack(() => {
			if (moving) settle(keys);
			keysWere = ready ? keys : null;
		});
	});
	function settle(keys: string[]) {
		const before = new Set(keysWere);
		const fresh = new Set(keys.filter((key) => !before.has(key)).map(rowOf).filter((row) => row !== null));
		glide?.after(fresh);
		moving = false;
	}

	// A row that was deleted fades where it stood, and the rows under it close the gap. When the whole list goes away, nothing fades.
	function leave(row: HTMLElement) {
		const place = moving ? glide?.placeOf(row) : undefined;
		if (place === undefined) return { duration: 0 };
		row.dataset.leaves = '';
		row.style.cssText += `; position: absolute; inset-inline: 0; margin: 0; top: ${place}px`;
		return dim();
	}

	const drag = reorder({
		axis: 'y',
		items() {
			flushSync(() => (ordering = true));
			return pinned.ids().map(rowOf).filter((row) => row !== null);
		},
		view: () => view,
		onLetGo: (row, velocity) => measure({ row, velocity }),
		onDone(change) {
			if (change) pinned.move(change.from, change.to);
			flushSync();
			if (moving) settle(rows.map((row) => row.key));
			ordering = false;
		}
	});
	onDestroy(() => {
		drag.end();
		glide?.end();
	});

	function rowKey(event: KeyboardEvent, item: ConversationSummary) {
		const by = { ArrowUp: -1 as const, ArrowDown: 1 as const }[event.key];
		if (!by || !item.pinned || !event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
		event.preventDefault();
		pinned.moveBy(item.id, by);
	}

	const countOf = (id: string) => chat.list.filter((item) => item.project === id).length;

	// The list closes, and the focus goes back to the button that opens it.
	function closeList() {
		chat.listOpen = false;
		focusListToggle();
	}
</script>

<aside id="chat-list" class="conv-list" aria-label={i18n.t('chat.list')} inert={!open} data-away={open ? undefined : 'start'}>
	<div class="conv-top">
		<div class="conv-new">
			<Button variant="primary" icon="compose" onclick={() => openNewChat(chat)}>{i18n.t('chat.new')}<kbd>{'Ctrl N'}</kbd></Button>
			<IconButton icon="search" label={i18n.t('chat.search')} aria-haspopup="dialog" onclick={() => shell.searchConversations()} />
			<!-- Shows only while the list lies over the conversation (a narrow window or 200% zoom). -->
			<IconButton icon="x" class="list-close" label={i18n.t('chat.listClose')} onclick={closeList} />
		</div>
	</div>
	<div class="conv-scroll" bind:this={view}>
		<div class="conv-group">{i18n.t('chat.projects')}</div>
		{#each projects.list as item (item.id)}
			{@const count = countOf(item.id)}
			<a class="conv-proj" href="#/chat/project/{item.id}" data-project={item.id} aria-current={project === item.id ? 'true' : undefined}
				><Icon name="folder" /><span class="t"><bdi>{item.name}</bdi></span><span class="n" aria-hidden="true">{count}</span><span class="sr-only">{i18n.t('project.conversationCount', { count })}</span></a
			>
		{/each}
		<button class="conv-proj add" aria-haspopup="dialog" onclick={() => shell.newProject()}><Icon name="plus" /><span class="t">{i18n.t('chat.newProject')}</span></button>
		{#if !chat.listLoaded}
			<div class="list-note">{#if chat.listError}{i18n.t('chat.listFailed', { error: chat.listError })}{:else}<Waiting text={i18n.t('chat.listLoading')} shape={wait.stage === 'shape'} count={6} />{/if}</div>
		{:else if chat.list.length === 0}
			<p class="list-note">{i18n.t('chat.listEmpty')}</p>
		{/if}
		<div class="convs" role="list" bind:this={list}>
			{#each part.drawn as { key, kind, group, item, place: at } (key)}
				<!-- The pointer can drag a pinned conversation. The keyboard has Alt with an arrow, and the menu of the row. -->
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div class={item ? 'conv-row' : 'conv-group'} role={item ? 'listitem' : undefined} aria-setsize={item ? chat.list.length : undefined} aria-posinset={item ? at : undefined} data-row={key} data-kind={kind} style:margin-block-start={part.space(key)} out:leave onpointerdown={(event) => item?.pinned && renaming !== item.id && drag.press(event, event.currentTarget)}>
					{#if !item}
						{i18n.t(groupTitle[group])}
					{:else}
						{#if renaming === item.id}
							<TextField class="conv-rename" aria-label={i18n.t('chat.renameLabel')} bind:value={renameText} bind:ref={renameField} onkeydown={(event: KeyboardEvent) => renameKey(event, item.id)} onblur={() => !moving && void saveRename(item.id)} />
						{:else}
							<ContextMenu label={i18n.t('chat.moreFor', { name: item.name || i18n.t('chat.untitled') })}>
								{#snippet target({ props })}
									<a {...props} class="conv" href="#/chat/{item.id}" data-conv={item.id} onpointerenter={warmMarkdown} onfocus={warmMarkdown} onkeydown={(event) => rowKey(event, item)} aria-keyshortcuts={item.pinned ? 'Alt+ArrowUp Alt+ArrowDown' : undefined} aria-current={!place && chat.current?.id === item.id ? 'true' : undefined}>
										{#if item.pinned}<Icon name="pin" class="pin" />{/if}
										{#if item.compare}<Icon name="columns" class="pin" />{:else if item.forked_from}<Icon name="branch" class="pin" />{/if}
										<span class="t"><bdi>{item.name || i18n.t('chat.untitled')}</bdi></span>
										<span class="when">{whenLabel(item.updated_at, now, i18n.locale, words)}</span>
										{#if chat.isRunning(item.id)}<span class={['gen-dot run', chat.current?.id === item.id && 'still']} aria-hidden="true"></span>{/if}
									</a>
								{/snippet}
								<ConversationMenu id={item.id} pinned={item.pinned} {onRename} />
							</ContextMenu>
							<Menu label={i18n.t('chat.moreFor', { name: item.name || i18n.t('chat.untitled') })}>
								{#snippet trigger({ props })}<IconButton {...props} size="sm" icon="dots" class="more" label={i18n.t('chat.moreFor', { name: item.name || i18n.t('chat.untitled') })} />{/snippet}
								<ConversationMenu id={item.id} pinned={item.pinned} {onRename} />
							</Menu>
						{/if}
					{/if}
				</div>
			{/each}
		</div>
	</div>
	<div class="conv-foot">
		<a href={chatPlaces.prompts.href} aria-current={place === 'prompts' ? 'page' : undefined}><Icon name="book" />{i18n.t('chat.prompts')}</a>
		<a href={chatPlaces.bin.href} aria-current={place === 'bin' ? 'page' : undefined} data-sveltekit-keepfocus><Icon name="trash" />{i18n.t('chat.bin')}{#if chat.trash.length > 0}<span class="n">{chat.trash.length}</span>{/if}</a>
	</div>
</aside>

<style>
	.conv-list { display: flex; flex-direction: column; min-height: 0; border-inline-end: 1px solid var(--border); background: var(--layer); will-change: transform; }
	.conv-top { padding: 14px 12px 6px; display: grid; gap: 8px; }
	.conv-top :global(.btn-primary) { justify-content: flex-start; }
	.conv-new { display: flex; align-items: center; gap: 6px; }
	.conv-new :global(.btn-primary) { flex: 1; min-width: 0; }
	.conv-new :global(.list-close) { display: none; flex: none; }
	@media (max-width: 999px) { .conv-new :global(.list-close) { display: inline-grid; } }
	@media (max-width: 1100px) { .conv-top :global(kbd) { display: none; } }
	.conv-top :global(.btn-primary kbd) { margin-inline-start: auto; background: transparent; color: var(--text-2); }
	.conv-scroll { flex: 1; overflow: auto; padding: 0 8px 16px; }
	.conv-group { font-size: 12px; font-weight: 600; color: var(--text-2); padding: 14px 10px 4px; }
	.convs { position: relative; }
	.conv-row { position: relative; border-radius: var(--r-s); }
	.conv-row:global([data-held]) { background: var(--surface); box-shadow: var(--shadow); }
	.convs > :global([data-leaves]) { pointer-events: none; }
	.conv { position: relative; display: flex; align-items: center; gap: 8px; width: 100%; height: var(--h-m); padding-inline: 10px 4px; border-radius: var(--r-s); font-size: 14px; text-align: start; color: var(--text); text-decoration: none; }
	.conv:hover, .conv-row:hover .conv { background: var(--fill-hover); }
	.conv[aria-current="true"] { background: var(--fill); font-weight: 600; }
	.conv .t { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.conv .when { font-size: 12px; color: var(--text-2); font-weight: 400; }
	.conv :global(svg.pin) { width: 14px; height: 14px; color: var(--text-2); }
	/* A conversation whose answer is still being written: the small working dot, which does not run across the row. */
	.conv .run { width: 7px; height: 7px; }
	.conv-row :global(.more) { position: absolute; inset-inline-end: 3px; top: 3px; opacity: 0; background: var(--fill-hover); }
	.conv-row:hover :global(.more), .conv-row:focus-within :global(.more), .conv-row :global(.more[aria-expanded="true"]) { opacity: 1; }
	.conv-row:is(:hover, :focus-within) :is(.when, .run), .conv-row:has(:global(.more[aria-expanded='true'])) :is(.when, .run) { visibility: hidden; }
	.conv-row :global(.conv[aria-current="true"] ~ .more) { background: var(--fill); }
	:global(.conv-rename) { height: var(--h-m); margin: 1px 0; font-size: 14px; }
	.conv-proj { display: flex; align-items: center; gap: 8px; width: 100%; height: var(--h-m); padding-inline: 10px 8px; border-radius: var(--r-s); font-size: 14px; text-align: start; color: var(--text); text-decoration: none; }
	.conv-proj[aria-current="true"] { background: var(--fill); font-weight: 600; }
	.conv-proj:hover { background: var(--fill-hover); }
	.conv-proj :global(svg.i) { width: 16px; height: 16px; color: var(--text-2); flex: none; }
	.conv-proj .t { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.conv-proj .n { font-size: 12px; color: var(--text-2); font-weight: 400; }
	.conv-proj.add { color: var(--text-2); }
	.conv-proj.add:hover { color: var(--text); }
	.list-note { margin: 8px 10px; font-size: 13px; color: var(--text-2); line-height: 1.6; }
	.conv-foot { flex: none; border-top: 1px solid var(--border); padding: 6px 8px 8px; display: grid; gap: 2px; }
	.conv-foot a { text-decoration: none; display: flex; align-items: center; gap: 8px; height: var(--h-m); padding-inline: 10px 8px; border-radius: var(--r-s); font-size: 14px; color: var(--text-2); }
	.conv-foot a:hover { background: var(--fill-hover); color: var(--text); }
	.conv-foot a[aria-current] { background: var(--fill); color: var(--text); font-weight: 600; }
	.conv-foot :global(svg.i) { width: 16px; height: 16px; }
	.conv-foot .n { margin-inline-start: auto; font-size: 12px; min-width: 20px; height: 20px; border-radius: 999px; --corner: round; display: inline-grid; place-items: center; background: var(--surface-2); color: var(--text-2); padding-inline: 6px; }
</style>
