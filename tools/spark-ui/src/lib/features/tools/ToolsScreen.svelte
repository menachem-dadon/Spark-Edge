<script lang="ts">
	import { onMount } from 'svelte';
	import { ApiError } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import Help from '$lib/design-system/components/Help.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Page from '$lib/design-system/components/Page.svelte';
	import ScreenTitle from '$lib/design-system/components/ScreenTitle.svelte';
	import Waiting from '$lib/design-system/components/Waiting.svelte';
	import { waits } from '$lib/design-system/waiting.svelte';
	import { lasting } from '$lib/design-system/lasting.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import AreaTabs from '$lib/features/shell/AreaTabs.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import '$lib/i18n/messages/he-help';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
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
	const explain = useExplain();
	const empty = $derived(explain('tools.emptyText'));
	const toast = useToast();

	let editing = $state(false);
	let edited = $state<McpServer | null>(null);
	let resources = $state<string | null>(null);
	const shownResources = lasting(() => resources);
	// The button that opened the resources: they stand under it.
	let opener = $state<HTMLElement | null>(null);
	let loadError = $state('');
	const wait = waits(() => live.mcp === null && !loadError);
	let picker = $state<HTMLInputElement | null>(null);

	const tabs = $derived([
		{ id: 'builtin' as const, href: '#/tools', label: i18n.t('tools.tabBuiltin') },
		{ id: 'servers' as const, href: '#/tools/servers', label: i18n.t('tools.tabServers'), count: tools.servers.length },
		{ id: 'behavior' as const, href: '#/tools/behavior', label: i18n.t('tools.tabBehavior') }
	]);

	onMount(() => {
		tools.connect().catch((reason: unknown) => (loadError = reason instanceof Error ? reason.message : String(reason)));
	});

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
				<ScreenTitle title={i18n.t('screen.tools')} {...explain('screen.toolsSub')} />
			</div>
			<div class="head-actions">
				<Button icon="upload" onclick={() => picker?.click()}>{i18n.t('tools.import')}</Button>
				<Button variant="primary" icon="plus" onclick={() => edit(null)}>{i18n.t('tools.add')}</Button>
			</div>
			<input bind:this={picker} type="file" accept=".json,application/json" hidden onchange={(event) => void picked(event)} />
		</div>
		<AreaTabs area="tools" {tabs} current={tab} label={i18n.t('tools.areas')} />
	{/snippet}

	<div id="tools-panel" role="tabpanel" aria-labelledby="tools-tab-{tab}" data-tab={tab}>
		{#if tab === 'builtin'}
			<BuiltinPanel />
		{:else if tab === 'behavior'}
			<BehaviorPanel />
		{:else}
			<p class="what"><Help name={i18n.t('tools.whatTitle')} words={i18n.t('tools.whatTitle')} text={i18n.t('tools.what')} /></p>
			{#if live.mcp === null && loadError}
				<div class="callout err"><Icon name="alert" /><div>{i18n.t('tools.loadFailed', { error: loadError })}</div></div>
			{:else if live.mcp === null || wait.stage === 'shape'}
				<Waiting text={i18n.t('tools.loading')} shape={wait.stage === 'shape'} kind="rows" count={3} height={72} />
			{:else if tools.servers.length === 0}
				<div class="none"><ScreenTitle level={2} title={i18n.t('tools.empty')} help={empty.help} /><p>{empty.short}</p></div>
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
<ResourcePicker open={resources !== null} anchor={opener} server={shownResources.value ?? ''} onOpenChange={(open) => !open && (resources = null)} />

<style>
	.what { margin: 16px 0 12px; }
	.srv-list { display: grid; gap: 10px; }
	.none { padding: 48px 24px; text-align: center; color: var(--text-2); }
	.none :global(h2) { font: 600 20px/1.3 var(--font-display); color: var(--text); margin: 0 0 6px; }
	.none p { margin: 0 auto; max-width: 480px; line-height: 1.7; }
</style>
