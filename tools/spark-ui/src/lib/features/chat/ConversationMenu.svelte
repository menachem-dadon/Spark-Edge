<script lang="ts">
	import { tick } from 'svelte';
	import { goto } from '$app/navigation';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import MenuSeparator from '$lib/design-system/components/MenuSeparator.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useProjects } from '$lib/features/projects/projects.svelte';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import type { MessageKey } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import { useCompact } from './compact-actions';

	// The actions of one conversation, in the list row menu, its right-click menu and the chat head (3.31).
	// The export comes later in wave UI-11 and says so.
	interface Props {
		id: string;
		pinned: boolean;
		onRename: (id: string) => void;
	}

	let { id, pinned, onRename }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const toast = useToast();
	const shell = useShell();
	const projects = useProjects();
	const compact = useCompact();
	// The menu shows its own items, or the projects that the conversation can move to.
	let moving = $state(false);
	let top = $state<HTMLElement | null>(null);
	const current = $derived(projects.find(chat.list.find((item) => item.id === id)?.project)?.id ?? '');

	async function turn(to: boolean) {
		moving = to;
		await tick();
		(top?.closest('[role="menu"]') ?? document).querySelector<HTMLElement>('[role="menuitem"]')?.focus();
	}

	async function move(project: string) {
		if (project === current) return;
		try {
			await chat.move(id, project);
			toast.show(project ? i18n.t('project.moved', { name: projects.find(project)?.name ?? '' }) : i18n.t('project.movedOut'));
		} catch (reason) {
			failed(reason);
		}
	}

	function failed(reason: unknown) {
		toast.show(i18n.t('chat.actionFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
	}

	async function pin() {
		try {
			await chat.pin(id, !pinned);
			toast.show(i18n.t(pinned ? 'chat.unpinnedToast' : 'chat.pinnedToast'));
		} catch (reason) {
			failed(reason);
		}
	}

	async function remove() {
		const wasOpen = chat.current?.id === id;
		try {
			await chat.remove(id);
		} catch (reason) {
			failed(reason);
			return;
		}
		if (wasOpen) void goto('#/chat');
		toast.show(i18n.t('chat.deleted'), {
			undo: () => {
				chat
					.restore(id)
					.then(() => toast.show(i18n.t('chat.restored')))
					.catch(failed);
			}
		});
	}

	async function duplicate() {
		try {
			const name = chat.list.find((item) => item.id === id)?.name || i18n.t('chat.untitled');
			const copy = await chat.duplicate(id, i18n.t('chat.copyOf', { name }));
			if (!copy) {
				toast.show(i18n.t('chat.duplicateBusy'), { tone: 'error' });
				return;
			}
			toast.show(i18n.t('chat.duplicated'), { action: { label: i18n.t('chat.duplicateOpen'), run: () => void goto(`#/chat/${copy}`) } });
		} catch (reason) {
			failed(reason);
		}
	}

	const soon = (key: MessageKey) => toast.show(i18n.t('cmd.soonToast', { name: i18n.t(key), wave: 'UI-11' }));
</script>

<span hidden bind:this={top}></span>
{#if moving}
	<MenuItem icon="prev" flip stay onSelect={() => void turn(false)}>{i18n.t('project.back')}</MenuItem>
	<MenuSeparator />
	<div class="projects" role="group" aria-label={i18n.t('chat.move')}>
		{#each projects.list as project (project.id)}
			<MenuItem icon="folder" end={project.id === current ? 'check' : undefined} onSelect={() => void move(project.id)}><span class="name"><bdi>{project.name}</bdi></span>{#if project.id === current}<span class="sr-only">{i18n.t('project.here')}</span>{/if}</MenuItem>
		{/each}
	</div>
	<MenuItem icon="plus" onSelect={() => shell.newProject(id)}>{i18n.t('chat.newProject')}</MenuItem>
	{#if current}<MenuItem icon="x" onSelect={() => void move('')}>{i18n.t('project.none')}</MenuItem>{/if}
{:else}
<MenuItem icon="edit" onSelect={() => onRename(id)}>{i18n.t('chat.rename')}</MenuItem>
<MenuItem icon="pin" onSelect={() => void pin()}>{i18n.t(pinned ? 'chat.unpin' : 'chat.pin')}</MenuItem>
<MenuItem icon="folder" end="next" stay onSelect={() => void turn(true)}>{i18n.t('chat.move')}</MenuItem>
<MenuItem icon="branch" onSelect={() => void duplicate()}>{i18n.t('chat.duplicate')}</MenuItem>
<MenuItem icon="layers" onSelect={() => void compact.now(id)}>{i18n.t('chat.compact')}</MenuItem>
<MenuItem icon="download" hint={i18n.t('chat.soon')} onSelect={() => soon('chat.export')}>{i18n.t('chat.export')}</MenuItem>
<MenuSeparator />
<MenuItem icon="trash" danger onSelect={() => void remove()}>{i18n.t('chat.delete')}</MenuItem>
{/if}

<style>
	.projects { max-height: 238px; overflow: auto; }
	.name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
