<script lang="ts">
	import { tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import MenuSeparator from '$lib/design-system/components/MenuSeparator.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useProjects } from '$lib/features/projects/projects.svelte';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { usePreferences } from '$lib/state/preferences.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import { useCompact } from './compact-actions';
	import { usePinnedOrder } from './pinned-order';
	import { placeOf } from './places';

	// The actions of one conversation, in the list row menu, its right-click menu and the chat head (3.31).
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
	const prefs = usePreferences();
	const order = usePinnedOrder();
	// The menu shows its own items, or the projects that the conversation can move to.
	let moving = $state(false);
	let top = $state<HTMLElement | null>(null);
	// A comparison has two branches, and no summary.
	const compared = $derived(chat.list.find((item) => item.id === id)?.compare);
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
			toast.say(project ? i18n.t('project.moved', { name: projects.find(project)?.name ?? '' }) : i18n.t('project.movedOut'));
		} catch (reason) {
			failed(reason);
		}
	}

	function failed(reason: unknown) {
		toast.show(i18n.t('chat.actionFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
	}

	async function pin() {
		// The list changes "pinned" on the way.
		const was = pinned;
		try {
			await chat.pin(id, !was);
			if (was) prefs.forgetPinned(id);
			toast.say(i18n.t(was ? 'chat.unpinnedToast' : 'chat.pinnedToast'));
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
		// The prompt library and the recycle bin stay open.
		if (wasOpen && !placeOf(page.route.id)) void goto('#/chat');
		toast.show(i18n.t('chat.deleted'), {
			undo: () => {
				chat
					.restore(id)
					.then(() => toast.say(i18n.t('chat.restored')))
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
{#if pinned}
	{#if order.canMove(id, -1)}<MenuItem icon="up" onSelect={() => order.moveBy(id, -1)}>{i18n.t('chat.moveUp')}</MenuItem>{/if}
	{#if order.canMove(id, 1)}<MenuItem icon="arrow-down" onSelect={() => order.moveBy(id, 1)}>{i18n.t('chat.moveDown')}</MenuItem>{/if}
{/if}
<MenuItem icon="folder" end="next" stay onSelect={() => void turn(true)}>{i18n.t('chat.move')}</MenuItem>
<MenuItem icon="branch" onSelect={() => void duplicate()}>{i18n.t('chat.duplicate')}</MenuItem>
{#if !compared}<MenuItem icon="layers" onSelect={() => void compact.now(id)}>{i18n.t('chat.compact')}</MenuItem>{/if}
<MenuItem icon="download" onSelect={() => (shell.exporting = { kind: 'conversation', id })}>{i18n.t('chat.export')}</MenuItem>
<MenuSeparator />
<MenuItem icon="trash" danger onSelect={() => void remove()}>{i18n.t('chat.delete')}</MenuItem>
{/if}

<style>
	.projects { max-height: 238px; overflow: auto; }
	.name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
