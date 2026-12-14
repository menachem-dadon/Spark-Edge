<script lang="ts">
	import { goto } from '$app/navigation';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Popover from '$lib/design-system/components/Popover.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { iconOf, sourceOf, toolsFor } from '$lib/features/tools/catalog';
	import { callLabel } from '$lib/features/tools/messages';
	import { OFF_KEY, sourcesOff } from '$lib/features/tools/settings';
	import { useTools } from '$lib/features/tools/tools.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import type { Capability } from './files';
	import { filesOf } from './tool-run';

	// The tools of this conversation (3.25): how many the model gets, and a switch for each server, for the working folder and
	// for each built-in tool. The switches are for this conversation only.
	interface Props {
		can: Capability;
	}

	let { can }: Props = $props();
	const chat = useChat();
	const tools = useTools();
	const i18n = useI18n();
	const uid = $props.id();
	let open = $state(false);

	const supported = $derived(chat.supportsTools(chat.model));
	const off = $derived(sourcesOff(chat.current?.settings ?? chat.draft.settings));
	const all = $derived(tools.all.filter((entry) => entry.permission !== 'block'));
	const given = $derived(toolsFor(tools.list?.tools ?? [], tools.settings, { supported, off, files: filesOf(chat.path).length > 0, vision: can.vision, audio: can.audio }));

	interface Row {
		source: string;
		icon: IconName;
		name: string;
		detail: string;
	}
	const rows = $derived.by((): Row[] => {
		const result = new Map<string, Row & { count: number }>();
		for (const entry of all) {
			const source = sourceOf(entry);
			const known = result.get(source);
			if (known) known.count += 1;
			else if (entry.source === 'mcp') result.set(source, { source, icon: 'plug', name: entry.server_name ?? '', detail: '', count: 1 });
			else if (entry.source === 'folder') result.set(source, { source, icon: 'folder', name: i18n.t('chat.toolsFolder'), detail: '', count: 1 });
			else result.set(source, { source, icon: iconOf(entry.name, entry.source), name: entry.source === 'custom' ? entry.name : callLabel(entry, false, i18n.t), detail: '', count: 0 });
		}
		return [...result.values()].map((row) => ({ ...row, detail: row.count ? i18n.t('mcp.countTools', { count: row.count }) : '' }));
	});

	// The list follows the servers and the choices of the Tools screen, also from another window.
	$effect(() => {
		void tools.live.mcp;
		void tools.live.ui?.values.tools;
		if (supported) tools.refresh().catch(() => undefined);
	});

	function toggle(source: string, on: boolean) {
		const next = on ? off.filter((item) => item !== source) : [...off, source];
		void chat.setConversationSettings({ [OFF_KEY]: next });
	}

	function manage() {
		open = false;
		void goto('#/tools');
	}
</script>

<Popover label={i18n.t('chat.toolsTitle')} bind:open>
	{#snippet trigger({ props })}<button {...props} class="chip"><Icon name="tool" />{i18n.t('chat.toolsCount', { count: given.length })}</button>{/snippet}
	<div class="head">{i18n.t('chat.toolsTitle')}</div>
	{#if supported !== true}
		<p class="note">{i18n.t(supported === false ? 'chat.toolsNoModel' : 'chat.toolsUnknown')}</p>
	{:else if rows.length === 0}
		<p class="note">{i18n.t('chat.toolsNone')}</p>
	{:else}
		<div class="rows">
			{#each rows as row, index (row.source)}
				<div class="row">
					<Icon name={row.icon} /><span class="name" id="{uid}-{index}"><bdi>{row.name}</bdi></span>
					{#if row.detail}<span class="muted">{row.detail}</span>{/if}
					<Switch aria-labelledby="{uid}-{index}" checked={!off.includes(row.source)} onchange={(event) => toggle(row.source, event.currentTarget.checked)} />
				</div>
			{/each}
		</div>
		<p class="note">{i18n.t('chat.toolsCost')}</p>
	{/if}
	{#snippet footer()}<LinkButton iconEnd="next" onclick={manage}>{i18n.t('chat.toolsManage')}</LinkButton>{/snippet}
</Popover>

<style>
	.chip { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding-inline: 10px; border-radius: 999px; font-size: 12.5px; color: var(--text-2); border: 1px solid var(--border); transition: background var(--m-fast), color var(--m-fast); }
	.chip:hover { background: var(--fill); color: var(--text); }
	.chip :global(svg.i) { width: 15px; height: 15px; }
	.head { padding: 6px 10px 4px; font-size: 11.5px; font-weight: 600; color: var(--text-2); }
	.rows { max-height: 320px; overflow: auto; }
	.row { display: flex; align-items: center; gap: 10px; min-height: 40px; padding: 4px 10px; font-size: 13.5px; }
	.row :global(svg.i) { width: 16px; height: 16px; flex: none; color: var(--text-2); }
	.row .muted { font-size: 12px; white-space: nowrap; }
	.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.note { margin: 0; padding: 6px 10px; font-size: 12px; line-height: 1.55; color: var(--text-2); }
</style>
