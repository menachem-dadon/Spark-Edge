<script lang="ts">
	import { goto } from '$app/navigation';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Popover from '$lib/design-system/components/Popover.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { globalSources, iconOf, toolsFor, type ToolSource } from '$lib/features/tools/catalog';
	import { callLabel } from '$lib/features/tools/messages';
	import { conversationOff } from '$lib/features/tools/settings';
	import ToolSwitch from '$lib/features/tools/ToolSwitch.svelte';
	import { useTools } from '$lib/features/tools/tools.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import type { Capability } from './files';
	import { menuClosed } from './focus';
	import { filesOf } from './tool-run';

	let { can }: { can: Capability } = $props();
	const chat = useChat();
	const tools = useTools();
	const i18n = useI18n();
	const toast = useToast();
	const uid = $props.id();
	let open = $state(false);

	const supported = $derived(chat.supportsTools(chat.model));
	const off = $derived(conversationOff(chat.current?.settings ?? {}));
	const rows = $derived(globalSources(tools.settings, tools.servers));
	const given = $derived(toolsFor(tools.list?.tools ?? [], tools.settings, {
		supported, off, files: filesOf(chat.path).length > 0, vision: can.vision, audio: can.audio
	}));

	$effect(() => {
		if (open && tools.live.mcp === null) tools.connect().catch(() => undefined);
	});
	$effect(() => {
		if (supported === true) tools.ready(tools.settings).catch(() => undefined);
	});

	function detailOf(item: ToolSource): string {
		if (item.kind === 'folder') {
			const folder = tools.settings.folder;
			if (!folder.path && !folder.enabled && !tools.list?.folder?.default) return i18n.t('builtin.folderNone');
			if (folder.enabled && !(folder.read || folder.write || folder.shell)) return i18n.t('chat.toolsFolderPermissions');
			if (folder.enabled && tools.list?.folder?.exists === false) return i18n.t('builtin.folderMissing');
		}
		if (item.kind === 'mcp' && item.on) {
			if (!tools.settings.behavior.mcp) return i18n.t('chat.toolsMcpOff');
			const server = tools.servers.find((value) => value.id === item.source.slice(4));
			if (server?.status === 'connecting') return i18n.t('tools.connecting');
			if (server?.status !== 'connected') return i18n.t('chat.toolsDisconnected');
			return i18n.t('mcp.countTools', { count: server.tools?.length ?? 0 });
		}
		return '';
	}

	async function toggle(source: string, on: boolean): Promise<void> {
		try {
			await tools.setSource(source, on);
		} catch (reason) {
			toast.show(i18n.t('chat.actionFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
			throw reason;
		}
	}

	function manage() {
		open = false;
		void goto('#/tools');
	}
</script>

<Popover label={i18n.t('chat.toolsTitle')} bind:open onCloseFocus={menuClosed}>
	{#snippet trigger({ props })}
		<button {...props} class="chip"><Icon name="tool" />{i18n.t('chat.toolsCount', { count: given.length })}</button>
	{/snippet}
	<div class="head">{i18n.t('chat.toolsTitle')}</div>
	<p class="note">{i18n.t('chat.toolsShared')}</p>
	{#if supported !== true}
		<p class="note">{i18n.t(supported === false ? 'chat.toolsNoModel' : 'chat.toolsUnknown')}</p>
	{/if}
	<div class="rows">
		{#each rows as item, index (item.source)}
			{@const mcp = item.kind === 'mcp' || item.kind === 'mcpGroup'}
			{@const title = item.kind === 'mcpGroup' ? i18n.t('behavior.mcp') : item.kind === 'folder' ? i18n.t('chat.toolsFolder') : item.kind === 'builtin' ? callLabel({ name: item.name, source: 'window' }, false, i18n.t) : item.name}
			{@const detail = detailOf(item)}
			<div class="row">
				<Icon name={mcp ? 'plug' : item.kind === 'folder' ? 'folder' : iconOf(item.name, item.kind === 'custom' ? 'custom' : 'window')} />
				<span class="name">
					<bdi id="{uid}-{index}">{title}</bdi>
					{#if detail}<span class="detail" id="{uid}-{index}-detail">{detail}</span>{/if}
				</span>
				<ToolSwitch aria-labelledby="{uid}-{index}" aria-describedby={detail ? uid + '-' + index + '-detail' : undefined} checked={item.on} onToggle={(value) => toggle(item.source, value)} />
			</div>
		{/each}
	</div>
	<p class="note cost">{i18n.t('chat.toolsCost')}</p>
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
	.detail { display: block; font-size: 12px; color: var(--text-2); white-space: normal; }
	.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.note { margin: 0; padding: 6px 10px; font-size: 12px; line-height: 1.55; color: var(--text-2); }
	.cost { border-top: 1px solid var(--border); margin-top: 4px; padding-top: 8px; }
</style>
