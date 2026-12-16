<script lang="ts">
	import { goto } from '$app/navigation';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Popover from '$lib/design-system/components/Popover.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { globalSources, iconOf, sourceOf, toolsFor } from '$lib/features/tools/catalog';
	import { callLabel } from '$lib/features/tools/messages';
	import { conversationOff, OFF_KEY, OWN_KEY, ownTools, sourcesOff } from '$lib/features/tools/settings';
	import { useTools } from '$lib/features/tools/tools.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import type { Capability } from './files';
	import { menuClosed } from './focus';
	import { filesOf } from './tool-run';

	// The tools the model gets (3.25, 8.3.8): how many, and a switch for each server, for the working folder and for each
	// built-in tool. The switches change the choice of the Tools screen, for every conversation. "Only in this
	// conversation" gives this conversation a choice of its own, on top of that one, and marks the button with a dot.
	interface Props {
		can: Capability;
	}

	let { can }: Props = $props();
	const chat = useChat();
	const tools = useTools();
	const i18n = useI18n();
	const toast = useToast();
	const uid = $props.id();
	let open = $state(false);

	const supported = $derived(chat.supportsTools(chat.model));
	const settings = $derived(chat.current?.settings ?? chat.draft.settings);
	const own = $derived(ownTools(settings));
	const off = $derived(conversationOff(settings));
	const all = $derived(tools.all.filter((entry) => entry.permission !== 'block' && entry.name !== 'read_attachment'));
	const given = $derived(toolsFor(tools.list?.tools ?? [], tools.settings, { supported, off, files: filesOf(chat.path).length > 0, vision: can.vision, audio: can.audio }));

	interface Row {
		source: string;
		icon: IconName;
		name: string;
		detail: string;
		on: boolean;
	}
	const counts = $derived.by(() => {
		const result = new Map<string, number>();
		for (const entry of all) if (entry.source === 'mcp' || entry.source === 'folder') result.set(sourceOf(entry), (result.get(sourceOf(entry)) ?? 0) + 1);
		return result;
	});
	const detailOf = (source: string) => (counts.get(source) ? i18n.t('mcp.countTools', { count: counts.get(source) ?? 0 }) : '');

	// This conversation alone: the tools that are on in the Tools screen, each with a switch for this conversation.
	const ownRows = $derived.by((): Row[] => {
		const result = new Map<string, Row>();
		for (const entry of all) {
			const source = sourceOf(entry);
			if (result.has(source)) continue;
			const on = !off.includes(source);
			if (entry.source === 'mcp') result.set(source, { source, icon: 'plug', name: entry.server_name ?? '', detail: detailOf(source), on });
			else if (entry.source === 'folder') result.set(source, { source, icon: 'folder', name: i18n.t('chat.toolsFolder'), detail: detailOf(source), on });
			else result.set(source, { source, icon: iconOf(entry.name, entry.source), name: entry.source === 'custom' ? entry.name : callLabel(entry, false, i18n.t), detail: '', on });
		}
		return [...result.values()];
	});

	// Every conversation: each source the Tools screen can turn on, also the ones that are off now.
	const sharedRows = $derived(
		globalSources(tools.settings, tools.servers).map(
			(item): Row => ({
				source: item.source,
				on: item.on,
				icon: item.kind === 'mcp' ? 'plug' : item.kind === 'folder' ? 'folder' : iconOf(item.name, item.kind === 'custom' ? 'custom' : 'window'),
				name: item.kind === 'mcp' ? item.name : item.kind === 'folder' ? i18n.t('chat.toolsFolder') : item.kind === 'custom' ? item.name : callLabel({ name: item.name, source: 'window' }, false, i18n.t),
				detail: item.on ? detailOf(item.source) : ''
			})
		)
	);
	const rows = $derived(own ? ownRows : sharedRows);

	// The list follows the servers and the choices of the Tools screen, also from another window.
	$effect(() => {
		void tools.live.mcp;
		void tools.live.ui?.values.tools;
		if (supported) tools.refresh().catch(() => undefined);
	});

	function toggle(source: string, on: boolean) {
		if (own) {
			const next = on ? off.filter((item) => item !== source) : [...off, source];
			void chat.setConversationSettings({ [OWN_KEY]: true, [OFF_KEY]: next });
			return;
		}
		tools.setSource(source, on).catch((reason: unknown) => toast.show(i18n.t('chat.actionFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' }));
	}

	// A choice of its own starts from the choice of every conversation; without it the conversation follows that one again.
	function setOwn(value: boolean) {
		void chat.setConversationSettings(value ? { [OWN_KEY]: true, [OFF_KEY]: sourcesOff(settings) } : { [OWN_KEY]: false, [OFF_KEY]: [] });
	}

	function manage() {
		open = false;
		void goto('#/tools');
	}
</script>

<Popover label={i18n.t('chat.toolsTitle')} bind:open onCloseFocus={menuClosed}>
	{#snippet trigger({ props })}
		<button {...props} class="chip"
			><Icon name="tool" />{i18n.t('chat.toolsCount', { count: given.length })}{#if own}<span class="own-dot" aria-hidden="true"></span><span class="sr-only">{i18n.t('chat.toolsOwnMark')}</span>{/if}</button
		>
	{/snippet}
	<div class="head">{i18n.t('chat.toolsTitle')}</div>
	{#if supported !== true}
		<p class="note">{i18n.t(supported === false ? 'chat.toolsNoModel' : 'chat.toolsUnknown')}</p>
	{:else}
		<div class="row own">
			<Icon name="chat" /><span class="name" id="{uid}-own">{i18n.t('chat.toolsOwn')}</span>
			<Switch aria-labelledby="{uid}-own" aria-describedby="{uid}-own-note" checked={own} onchange={(event) => setOwn(event.currentTarget.checked)} />
		</div>
		<p class="note" id="{uid}-own-note">{i18n.t(own ? 'chat.toolsOwnNote' : 'chat.toolsShared')}</p>
		{#if rows.length === 0}
			<p class="note">{i18n.t('chat.toolsNone')}</p>
		{:else}
			<div class="rows">
				{#each rows as row, index (row.source)}
					<div class="row">
						<Icon name={row.icon} /><span class="name" id="{uid}-{index}"><bdi>{row.name}</bdi></span>
						{#if row.detail}<span class="muted">{row.detail}</span>{/if}
						<Switch aria-labelledby="{uid}-{index}" checked={row.on} onchange={(event) => toggle(row.source, event.currentTarget.checked)} />
					</div>
				{/each}
			</div>
			<p class="note">{i18n.t('chat.toolsCost')}</p>
		{/if}
	{/if}
	{#snippet footer()}<LinkButton iconEnd="next" onclick={manage}>{i18n.t('chat.toolsManage')}</LinkButton>{/snippet}
</Popover>

<style>
	.chip { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding-inline: 10px; border-radius: 999px; font-size: 12.5px; color: var(--text-2); border: 1px solid var(--border); transition: background var(--m-fast), color var(--m-fast); }
	.chip:hover { background: var(--fill); color: var(--text); }
	.chip :global(svg.i) { width: 15px; height: 15px; }
	/* This conversation has its own choice of tools. */
	.own-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); margin-inline-start: 2px; }
	.head { padding: 6px 10px 4px; font-size: 11.5px; font-weight: 600; color: var(--text-2); }
	.rows { max-height: 320px; overflow: auto; }
	.row { display: flex; align-items: center; gap: 10px; min-height: 40px; padding: 4px 10px; font-size: 13.5px; }
	.row :global(svg.i) { width: 16px; height: 16px; flex: none; color: var(--text-2); }
	.row .muted { font-size: 12px; white-space: nowrap; }
	.row.own { border-bottom: 1px solid var(--border); margin-bottom: 2px; }
	.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.note { margin: 0; padding: 6px 10px; font-size: 12px; line-height: 1.55; color: var(--text-2); }
</style>
