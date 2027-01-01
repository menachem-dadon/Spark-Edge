<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { api, diagnosticsUrl } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import type { RequestRow } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import { scrollerOf } from '$lib/design-system/rows.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { sourceName } from '$lib/features/server/server';
	import AreaTabs from '$lib/features/shell/AreaTabs.svelte';
	import Page from '$lib/design-system/components/Page.svelte';
	import { saveLink } from '$lib/files';
	import '$lib/i18n/messages/he-activity';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import EngineBoard from './EngineBoard.svelte';
	import LogsTab from './LogsTab.svelte';
	import { headline, merged, nowKey, type RequestsLook } from './requests';
	import RequestsTab from './RequestsTab.svelte';

	// Activity (11.x): what the engine does now, who asked for it, and the logs.
	interface Props {
		tab: 'engine' | 'requests' | 'logs';
	}

	let { tab }: Props = $props();
	const i18n = useI18n();
	const live = useLive();
	const toast = useToast();

	let saved = $state.raw<RequestRow[]>([]);
	let loading = $state(true);
	let error = $state('');
	let resetting = $state(false);

	const active = $derived(live.requests?.active ?? []);
	const requests = $derived(merged(saved, active));
	const lead = $derived(headline(active));
	const tabs = $derived([
		{ id: 'engine' as const, href: '#/activity', label: i18n.t('activity.tabEngine') },
		{ id: 'requests' as const, href: '#/activity/requests', label: i18n.t('activity.tabRequests') },
		{ id: 'logs' as const, href: '#/activity/logs', label: i18n.t('activity.tabLogs') }
	]);

	async function refresh() {
		try {
			saved = (await api.getRequests()).requests;
			error = '';
		} catch (reason) {
			error = errorText(describeError(reason, i18n.locale));
		} finally {
			loading = false;
		}
	}

	// The live channel has only the running requests, so the list comes again when one starts or ends.
	const revision = $derived(live.requests?.revision);
	$effect(() => {
		void revision;
		untrack(() => void refresh());
	});

	async function reset() {
		resetting = true;
		try {
			await api.resetActivity();
			toast.say(i18n.t('activity.resetDone'));
		} catch (reason) {
			toast.show(errorText(describeError(reason, i18n.locale)), { tone: 'error' });
		} finally {
			resetting = false;
		}
	}

	// From a request to its events in the log, and back to the same request: open, and at the same place of the list.
	let look = $state<RequestsLook>({ query: '', filter: 'all', open: null });
	let panel = $state<HTMLElement | null>(null);
	let logRequest = $state('');
	let cameFrom = $state.raw<{ top: number } | null>(null);
	function showEvents(id: string) {
		cameFrom = { top: panel ? scrollerOf(panel).scrollTop : 0 };
		logRequest = id;
		void goto('#/activity/logs');
	}
	// All the events show again, so the way back to the request ends.
	$effect(() => {
		if (!logRequest) cameFrom = null;
	});
	$effect(() => {
		if (tab !== 'requests') return;
		untrack(() => {
			const was = cameFrom;
			logRequest = '';
			// The page goes to its top with every tab, and only then to its place.
			if (was) void tick().then(() => panel && (scrollerOf(panel).scrollTop = was.top));
		});
	});

	function diagnostics() {
		saveLink(diagnosticsUrl);
		toast.show(i18n.t('cmd.diagnosticsStarted'));
	}
</script>

<Page scrollKey={tab}>
	{#snippet head()}
		<div class="page-head">
			<div>
				<h1 class="page-title">{i18n.t('screen.activity')}</h1>
			</div>
			<div class="head-actions">
				<LevelGate min="advanced"><Button icon="refresh" disabled={resetting} onclick={() => void reset()}>{i18n.t('activity.reset')}</Button></LevelGate>
				<Button icon="download" onclick={diagnostics}>{i18n.t('activity.diagnostics')}</Button>
			</div>
		</div>
		<AreaTabs area="activity" {tabs} current={tab} label={i18n.t('activity.areas')}>
			{#snippet end()}
				{#if lead}
					{@const params = { state: i18n.t(nowKey(lead.state)), source: sourceName(lead.source, i18n.t) }}
					<span class="pill pill-live" role="status"><span class="d"></span>{active.length > 1 ? i18n.t('activity.nowMore', { ...params, count: active.length - 1 }) : i18n.t('activity.now', params)}</span>
				{:else}
					<span class="muted quiet">{i18n.t('activity.quiet')}</span>
				{/if}
			{/snippet}
		</AreaTabs>
	{/snippet}

	<div id="activity-panel" bind:this={panel} role="tabpanel" aria-labelledby="activity-tab-{tab}">
		{#if tab === 'requests'}<RequestsTab {requests} {loading} {error} bind:look onEvents={showEvents} />{:else if tab === 'logs'}<LogsTab bind:request={logRequest} fromList={cameFrom !== null} />{:else}<EngineBoard {requests} />{/if}
	</div>
</Page>

<style>
	.quiet { font-size: 13px; }
</style>
