<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { ApiError } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Page from '$lib/design-system/components/Page.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import BehaviorPanel from './BehaviorPanel.svelte';
	import BuiltinPanel from './BuiltinPanel.svelte';
	import McpDialog from './McpDialog.svelte';
	import { problemText } from './messages';
	import ResourcePicker from './ResourcePicker.svelte';
	import ServerCard from './ServerCard.svelte';
	import { useTools } from './tools.svelte';
	import type { McpServer } from './types';

	// Tools and MCP (5.x): the MCP servers with their tools, the tools of Spark Edge, and how the model may use them.
	interface Props {
		tab: 'servers' | 'builtin' | 'behavior';
	}

	let { tab }: Props = $props();
	const tools = useTools();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();

	let editing = $state(false);
	let edited = $state<McpServer | null>(null);
	let resources = $state<string | null>(null);
	// The button that opened the resources: they stand under it.
	let opener = $state<HTMLElement | null>(null);
	let loadError = $state('');
	let picker = $state<HTMLInputElement | null>(null);

	const tabs = $derived([
		{ id: 'builtin' as const, href: '#/tools', label: i18n.t('tools.tabBuiltin') },
		{ id: 'servers' as const, href: '#/tools/servers', label: i18n.t('tools.tabServers'), count: tools.servers.length },
		{ id: 'behavior' as const, href: '#/tools/behavior', label: i18n.t('tools.tabBehavior') }
	]);

	onMount(() => {
		tools.connect().catch((reason: unknown) => (loadError = reason instanceof Error ? reason.message : String(reason)));
	});

	// Arrow keys move between the tabs, as in a tab list.
	function keydown(event: KeyboardEvent) {
		const keys = i18n.dir === 'rtl' ? { ArrowLeft: 1, ArrowRight: -1 } : { ArrowLeft: -1, ArrowRight: 1 };
		const step = keys[event.key as keyof typeof keys];
		if (!step) return;
		event.preventDefault();
		const index = tabs.findIndex((item) => item.id === tab);
		const next = tabs[(index + step + tabs.length) % tabs.length];
		if (next) void goto(next.href).then(() => document.getElementById(`tools-tab-${next.id}`)?.focus());
	}

	function edit(server: McpServer | null) {
		edited = server;
		editing = true;
	}

	async function picked(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		event.currentTarget.value = '';
		if (!file) return;
		let content: unknown;
		try {
			content = JSON.parse(await file.text());
		} catch {
			toast.show(i18n.t('tools.importBad', { file: file.name }), { tone: 'error' });
			return;
		}
		try {
			const result = await tools.import(content);
			const skipped = result.skipped.length ? i18n.t('tools.importSkipped', { count: result.skipped.length, names: result.skipped.map((item) => item.name).join(', ') }) : '';
			const added = result.added.length ? i18n.t('tools.imported', { count: result.added.length, file: file.name }) : skipped ? '' : i18n.t('tools.importNone', { file: file.name });
			toast.show([added, skipped].filter(Boolean).join(' '), result.added.length ? {} : { tone: 'error' });
		} catch (reason) {
			const text = reason instanceof ApiError && reason.reason === 'request' ? i18n.t('tools.importBad', { file: file.name }) : i18n.t('tools.saveFailed', { error: problemText(reason, i18n.t) });
			toast.show(text, { tone: 'error' });
		}
	}
</script>

<Page scrollKey={tab}>
	{#snippet head()}
		<div class="page-head">
			<div>
				<h1 class="page-title">{i18n.t('screen.tools')}</h1>
				<div class="page-sub">{i18n.t('screen.toolsSub')}</div>
			</div>
			<div class="head-actions">
				<Button icon="upload" onclick={() => picker?.click()}>{i18n.t('tools.import')}</Button>
				<Button variant="primary" icon="plus" onclick={() => edit(null)}>{i18n.t('tools.add')}</Button>
			</div>
			<input bind:this={picker} type="file" accept=".json,application/json" hidden onchange={(event) => void picked(event)} />
		</div>
		<div class="tabs-row">
			<!-- svelte-ignore a11y_interactive_supports_focus -->
			<div class="seg-tabs" role="tablist" aria-label={i18n.t('tools.areas')} tabindex="-1" onkeydown={keydown}>
				{#each tabs as item (item.id)}
					<a id="tools-tab-{item.id}" role="tab" href={item.href} aria-selected={item.id === tab} aria-controls="tools-panel" tabindex={item.id === tab ? 0 : -1}>
						{item.label}{#if item.count}<span class="count">{item.count}</span>{/if}
					</a>
				{/each}
			</div>
		</div>
	{/snippet}

	<div id="tools-panel" role="tabpanel" aria-labelledby="tools-tab-{tab}" data-tab={tab}>
		{#if tab === 'builtin'}
			<BuiltinPanel />
		{:else if tab === 'behavior'}
			<BehaviorPanel />
		{:else}
			<div class="callout info what"><Icon name="info" /><div><b>{i18n.t('tools.whatTitle')}</b>{' '}{i18n.t('tools.what')}</div></div>
			{#if live.mcp === null && loadError}
				<div class="callout err"><Icon name="alert" /><div>{i18n.t('tools.loadFailed', { error: loadError })}</div></div>
			{:else if live.mcp === null}
				<p class="muted" role="status">{i18n.t('tools.loading')}</p>
			{:else if tools.servers.length === 0}
				<div class="none"><h2>{i18n.t('tools.empty')}</h2><p>{i18n.t('tools.emptyText')}</p></div>
			{:else}
				<div class="srv-list" role="list" aria-label={i18n.t('tools.tabServers')}>
					{#each tools.servers as server (server.id)}
						<div role="listitem"><ServerCard {server} onEdit={() => edit(server)} onResources={(button) => ((opener = button), (resources = server.id))} /></div>
					{/each}
				</div>
			{/if}
		{/if}
	</div>
</Page>
<McpDialog bind:open={editing} server={edited} />
<ResourcePicker open={resources !== null} anchor={opener} server={resources ?? ''} onOpenChange={(open) => !open && (resources = null)} />

<style>
	.what { margin: 16px 0 12px; }
	.srv-list { display: grid; gap: 10px; }
	.none { padding: 48px 24px; text-align: center; color: var(--text-2); }
	.none h2 { font: 600 18px/1.3 var(--font-display); color: var(--text); margin: 0 0 6px; }
	.none p { margin: 0 auto; max-width: 480px; line-height: 1.7; }
</style>
