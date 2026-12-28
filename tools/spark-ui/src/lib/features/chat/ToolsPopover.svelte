<script lang="ts">
	import { goto } from '$app/navigation';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Popover from '$lib/design-system/components/Popover.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { globalSources, iconOf, type ToolSource } from '$lib/features/tools/catalog';
	import ToolSwitch from '$lib/features/tools/ToolSwitch.svelte';
	import { useTools } from '$lib/features/tools/tools.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import { menuClosed } from './focus';

	const chat = useChat();
	const tools = useTools();
	const i18n = useI18n();
	const toast = useToast();
	const uid = $props.id();
	let open = $state(false);

	const supported = $derived(chat.supportsTools(chat.model));
	const rows = $derived(globalSources(tools.settings, tools.servers));
	// The button counts the switches that are on, also when one switch gives the model a few tools.
	const count = $derived(rows.filter((item) => item.on).length);
	// The same names as in the Tools screen.
	const titles = $derived<Record<string, string>>({
		read: i18n.t('builtin.read'), write: i18n.t('builtin.write'), shell: i18n.t('builtin.shell'),
		computer_status: i18n.t('builtin.computer'), search_conversations: i18n.t('builtin.conversations'), run_javascript: i18n.t('builtin.javascript'), symbolic_math: i18n.t('builtin.math')
	});
	const folderIcons = { read: 'search', write: 'edit', shell: 'code' } as const;

	$effect(() => {
		if (open && tools.live.mcp === null) tools.connect().catch(() => undefined);
	});
	$effect(() => {
		if (supported === true) tools.ready(tools.settings).catch(() => undefined);
	});

	function detailOf(item: ToolSource): string {
		if (item.kind === 'folder' && item.on) {
			const folder = tools.list?.folder;
			if (folder?.exists === false) return i18n.t('builtin.folderMissing');
			if (folder?.error) return i18n.t('builtin.folderFailed', { error: folder.error });
		}
		if (item.kind === 'mcp' && item.on) {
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
		<button {...props} class="chip"><Icon name="tool" /><span>{i18n.t('chat.toolsCount', { count })}</span></button>
	{/snippet}
	<div class="head">{i18n.t('chat.toolsTitle')}</div>
	<p class="note">{i18n.t('chat.toolsShared')}</p>
	{#if supported !== true}
		<p class="note">{i18n.t(supported === false ? 'chat.toolsNoModel' : 'chat.toolsUnknown')}</p>
	{/if}
	<div class="rows">
		{#each rows as item, index (item.source)}
			{@const title = item.kind === 'folder' || item.kind === 'builtin' ? titles[item.name] : item.name}
			{@const detail = detailOf(item)}
			<div class="row">
				<Icon name={item.kind === 'mcp' ? 'plug' : item.kind === 'folder' ? folderIcons[item.name as keyof typeof folderIcons] : iconOf(item.name, item.kind === 'custom' ? 'custom' : 'window')} />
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
	.chip { display: inline-flex; flex: none; align-items: center; gap: 6px; height: var(--h-s); padding-inline: 10px; border-radius: 999px; --corner: round; font-size: 13px; color: var(--text-2); border: 1px solid transparent; transition: background var(--m-fast), color var(--m-fast); background: var(--fill); }
	.chip:hover { background: var(--btn-hover); color: var(--text); }
	.chip :global(svg.i) { width: 15px; height: 15px; }
	.chip span { white-space: nowrap; }
	.head { padding: 6px 10px 4px; font-size: 12px; font-weight: 600; color: var(--text-2); }
	.rows { max-height: 320px; overflow: auto; }
	.row { display: flex; align-items: center; gap: 10px; min-height: 40px; padding: 4px 10px; font-size: 14px; }
	.row :global(svg.i) { width: 16px; height: 16px; flex: none; color: var(--text-2); }
	.detail { display: block; font-size: 12px; color: var(--text-2); white-space: normal; }
	.name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.note { margin: 0; padding: 6px 10px; font-size: 12px; line-height: 1.55; color: var(--text-2); }
	.cost { border-top: 1px solid var(--border); margin-top: 4px; padding-top: 8px; }
</style>
