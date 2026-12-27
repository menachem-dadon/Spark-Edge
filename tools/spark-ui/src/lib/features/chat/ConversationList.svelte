<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import ContextMenu from '$lib/design-system/components/ContextMenu.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import type { MessageKey } from '$lib/i18n';
	import { useProjects } from '$lib/features/projects/projects.svelte';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import ConversationMenu from './ConversationMenu.svelte';
	import { focusListToggle } from './focus';
	import { groupList, whenLabel, type ListGroup } from './groups';
	import { warmMarkdown } from './markdown-library';
	import { openNewChat } from './new-chat';
	import { chatPlaces, type ChatPlace } from './places';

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
	const toast = useToast();
	const shell = useShell();
	const projects = useProjects();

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

	$effect(() => {
		if (!renaming) return;
		renameText = chat.list.find((item) => item.id === renaming)?.name || i18n.t('chat.untitled');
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

	const countOf = (id: string) => chat.list.filter((item) => item.project === id).length;

	// The list closes, and the focus goes back to the button that opens it.
	function closeList() {
		chat.listOpen = false;
		focusListToggle();
	}
</script>

<aside class="conv-list" aria-label={i18n.t('chat.list')} inert={!open} data-away={open ? undefined : 'start'}>
	<div class="conv-top">
		<div class="conv-new">
			<Button variant="primary" icon="compose" onclick={() => openNewChat(chat)}>{i18n.t('chat.new')}<kbd>{'Ctrl N'}</kbd></Button>
			<IconButton icon="search" label={i18n.t('chat.search')} title={i18n.t('chat.search')} aria-haspopup="dialog" onclick={() => shell.searchConversations()} />
			<!-- Shows only while the list lies over the conversation (a narrow window or 200% zoom). -->
			<IconButton icon="x" class="list-close" label={i18n.t('chat.listClose')} onclick={closeList} />
		</div>
	</div>
	<div class="conv-scroll">
		<div class="conv-group">{i18n.t('chat.projects')}</div>
		{#each projects.list as item (item.id)}
			{@const count = countOf(item.id)}
			<a class="conv-proj" href="#/chat/project/{item.id}" data-project={item.id} aria-current={project === item.id ? 'true' : undefined}
				><Icon name="folder" /><span class="t"><bdi>{item.name}</bdi></span><span class="n" aria-hidden="true">{count}</span><span class="sr-only">{i18n.t('project.conversationCount', { count })}</span></a
			>
		{/each}
		<button class="conv-proj add" aria-haspopup="dialog" onclick={() => shell.newProject()}><Icon name="plus" /><span class="t">{i18n.t('chat.newProject')}</span></button>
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
								<a {...props} class="conv" href="#/chat/{item.id}" data-conv={item.id} onpointerenter={warmMarkdown} onfocus={warmMarkdown} aria-current={!place && chat.current?.id === item.id ? 'true' : undefined}>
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
					</div>
				{/if}
			{/each}
		{/each}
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
	.conv-row:is(:hover, :focus-within) :is(.when, .run), .conv-row:has(:global(.more[aria-expanded='true'])) :is(.when, .run) { visibility: hidden; }
	.conv-row :global(.conv[aria-current="true"] ~ .more) { background: var(--fill); }
	:global(.conv-rename) { height: 34px; margin: 1px 0; font-size: 13.5px; }
	.conv-proj { display: flex; align-items: center; gap: 8px; width: 100%; height: 34px; padding-inline: 10px 8px; border-radius: 8px; font-size: 13.5px; text-align: start; color: var(--text); text-decoration: none; }
	.conv-proj[aria-current="true"] { background: var(--fill); font-weight: 600; }
	.conv-proj:hover { background: var(--fill-hover); }
	.conv-proj :global(svg.i) { width: 16px; height: 16px; color: var(--text-2); flex: none; }
	.conv-proj .t { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.conv-proj .n { font-size: 11.5px; color: var(--text-2); font-weight: 400; }
	.conv-proj.add { color: var(--text-2); }
	.conv-proj.add:hover { color: var(--text); }
	.list-note { margin: 8px 10px; font-size: 12.5px; color: var(--text-2); line-height: 1.6; }
	.conv-foot { flex: none; border-top: 1px solid var(--border); padding: 6px 8px 8px; display: grid; gap: 2px; }
	.conv-foot a { text-decoration: none; display: flex; align-items: center; gap: 8px; height: 32px; padding-inline: 10px 8px; border-radius: 8px; font-size: 13px; color: var(--text-2); }
	.conv-foot a:hover { background: var(--fill-hover); color: var(--text); }
	.conv-foot a[aria-current] { background: var(--fill); color: var(--text); font-weight: 600; }
	.conv-foot :global(svg.i) { width: 16px; height: 16px; }
	.conv-foot .n { margin-inline-start: auto; font-size: 11.5px; min-width: 20px; height: 20px; border-radius: 999px; display: inline-grid; place-items: center; background: var(--surface-2); color: var(--text-2); padding-inline: 6px; }
</style>
