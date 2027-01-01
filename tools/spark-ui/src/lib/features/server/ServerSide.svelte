<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import ConfirmDialog from '$lib/design-system/components/ConfirmDialog.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Help from '$lib/design-system/components/Help.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import { libraryFit } from '$lib/features/models/fit';
	import MemoryBar from '$lib/features/models/MemoryBar.svelte';
	import { isLoaded } from '$lib/features/models/model-info';
	import { makerImage, userImage, vendorOf } from '$lib/features/models/vendors';
	import VendorMark from '$lib/design-system/components/VendorMark.svelte';
	import { loadFraction } from '$lib/state/engine';
	import { useLive } from '$lib/state/live.svelte';
	import '$lib/i18n/messages/he-help';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import { clients, stateKey } from './server';

	// The side of the Server screen: the loaded models, who is connected, and the way out of Spark Edge.
	const i18n = useI18n();
	const explain = useExplain();
	const live = useLive();
	const toast = useToast();
	const actions = useModelActions();

	let busy = $state('');
	let exiting = $state(false);
	let now = $state(Date.now());

	const modelName = (id: string) => live.library?.models.find((model) => model.id === id)?.display_name ?? id;
	const memory = $derived(live.metrics?.memory.total_bytes ?? 0);
	const helper = $derived(live.status?.config?.background_model ?? '');
	const loaded = $derived(
		live.models
			.filter((model) => isLoaded(model.status.value) || model.status.value === 'loading')
			.map((model) => {
				const row = live.library?.models.find((item) => item.id === model.id);
				const name = row?.display_name ?? model.name ?? model.id;
				return { id: model.id, name, vendor: vendorOf({ display_name: name, path: row?.path ?? '', metadata: row?.metadata }), image: row ? makerImage(row) : undefined, custom: row ? userImage(row) : undefined, loading: model.status.value === 'loading', percent: Math.round(loadFraction(model.status) * 100), fit: row ? libraryFit(row, memory, { metrics: live.metrics?.models[model.id] }) : undefined, helper: model.id === helper };
			})
	);
	const connected = $derived(clients(live.requests, i18n.t));
	const working = $derived(connected.some((client) => client.request));

	// The seconds of a running request grow on the screen.
	$effect(() => {
		if (!working) return;
		now = Date.now();
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});

	async function unload(ids: readonly string[], text: string) {
		if (busy) return;
		busy = ids.length > 1 ? 'all' : (ids[0] ?? '');
		try {
			for (const id of ids) {
				await api.unloadModel(id);
				live.markModel(id, 'unloaded');
			}
			toast.say(text);
		} catch (reason) {
			actions.error(reason);
		} finally {
			busy = '';
		}
	}

	async function exit() {
		try {
			await api.shutdown();
		} catch (reason) {
			actions.error(reason);
		}
	}
</script>

<div class="side">
	<div class="card" data-card="loaded">
		<h3>{i18n.t('server.now')}</h3>
		<!-- The place of one model is kept, so the cards below stay when it loads. -->
		<div class="now">
		{#each loaded as model (model.id)}
			<div class="mini-model">
				<span class="hex-tile" aria-hidden="true"><VendorMark vendor={model.vendor} image={model.image} custom={model.custom} /></span>
				<div>
					<div class="mname small"><bdi>{model.name}</bdi>{#if model.helper}<span class="pill pill-helper">{i18n.t('server.helperPill')}</span>{/if}</div>
					{#if model.loading}
						<div class="muted state" role="status">{i18n.t('strip.loading', { percent: `${model.percent}%` })}</div>
					{:else}
						{#if model.fit}<div class="bar"><MemoryBar fit={model.fit} now={1} /></div>{/if}
					{/if}
				</div>
				<IconButton size="sm" icon="power" disabled={busy !== ''} label={i18n.t('server.unload', { model: model.name })} onclick={() => void unload([model.id], i18n.t('page.unloaded'))} />
			</div>
		{:else}
			<p class="muted text">{i18n.t('server.nothingLoaded')}</p>
		{/each}
		{#if loaded.length > 0}
			<Button size="sm" block class="all" disabled={busy !== ''} onclick={() => void unload(loaded.map((model) => model.id), i18n.t('server.unloadedAll'))}>{i18n.t('server.unloadAll')}</Button>
		{/if}
		</div>
	</div>

	<div class="card" data-card="clients">
		<h3>{i18n.t('server.connected')}</h3>
		{#each connected as client (client.source.kind + client.source.id + client.name)}
			<div class="client">
				<span class={client.request ? 'gen-dot' : 'live-dot'} aria-hidden="true"></span>
				<span class="grow">
					<b>{client.name}</b><br />
					<span class="muted">{#if client.request}{i18n.t(stateKey(client.request.state))} · <bdi>{modelName(client.request.model)}</bdi>{:else}{i18n.t('server.waiting')}{/if}</span>
				</span>
				{#if client.request}<span class="muted">{i18n.t('server.seconds', { count: Math.max(0, Math.round((now - client.request.started_ms) / 1000)) })}</span>{/if}
			</div>
		{:else}
			<p class="muted text">{i18n.t('server.nobody')}</p>
		{/each}
		<LinkButton class="to-requests" iconEnd="next" onclick={() => void goto('#/activity/requests')}>{i18n.t('server.allRequests')}</LinkButton>
	</div>

	<div class="card" data-card="exit">
		<h3>{i18n.t('server.exit')}<Help name={i18n.t('server.exit')} text={i18n.t('server.exitText')} /></h3>
		<p class="muted text">{explain('server.exitText').short}</p>
		<Button size="sm" variant="danger" icon="power" onclick={() => (exiting = true)}>{i18n.t('server.exitAction')}</Button>
	</div>
</div>

<ConfirmDialog bind:open={exiting} title={i18n.t('server.exitTitle')} confirm={i18n.t('server.exitAction')} onConfirm={() => void exit()}>
	<p>{i18n.t('server.exitText')}</p>
	{#if (live.requests?.active.length ?? 0) > 0}<p><b>{i18n.t('server.exitBusy')}</b></p>{/if}
</ConfirmDialog>

<style>
	.side { display: grid; gap: 16px; }
	.now { min-height: 95px; }
	.mini-model { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 8px 0; }
	.mini-model + .mini-model { border-top: 1px solid var(--line-soft); }
	.mini-model .hex-tile { width: 28px; height: 31px; font-size: 12px; }
	.bar { margin-top: 6px; }
	.mname.small { font-size: 14px; }
	.mname.small bdi { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.state { font-size: 12px; margin-top: 2px; }
	.text { margin: 0 0 12px; font-size: 13px; line-height: 1.6; }
	.side :global(.all) { margin-top: 10px; }
	.side :global(.to-requests) { margin-top: 8px; }
	.client { display: flex; align-items: center; gap: 10px; padding: 7px 0; font-size: 13px; }
	.client .grow { flex: 1; min-width: 0; overflow-wrap: anywhere; }
	.client .gen-dot { width: 7px; height: 7px; }
</style>
