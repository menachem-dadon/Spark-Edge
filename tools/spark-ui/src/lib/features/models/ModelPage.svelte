<script lang="ts">
	import { untrack } from 'svelte';
	import { api, ApiError } from '$lib/api/client';
	import type { ModelProfile, ModelProfileState } from '$lib/api/types';
	import { describeError, errorText } from '$lib/api/errors';
	import BackLink from '$lib/design-system/components/BackLink.svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { formatBytes, formatNumber } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n, useLevel } from '$lib/state/ui-scope';
	import { useModelActions } from './actions.svelte';
	import ModelImage from './ModelImage.svelte';
	import ModelSettings from './ModelSettings.svelte';
	import ModelSide from './ModelSide.svelte';
	import { capabilitiesOf, isLoaded, libraryFit, measuredSpeed, paramsOf, quantOf, runtimeStatus } from './model-info';
	import { makerImage, userImage, makerName, vendorOf } from './vendors';
	import VendorMark from '$lib/design-system/components/VendorMark.svelte';
	import { contextLabel, profileChanges } from './profile';
	import { fileNameOf } from './model-names';

	interface Props {
		id: string;
	}

	let { id }: Props = $props();
	const i18n = useI18n();
	const level = useLevel();
	const live = useLive();
	const toast = useToast();
	const shell = useShell();
	const actions = useModelActions();

	let profile = $state<ModelProfileState | null>(null);
	let failed = $state('');
	let engines = $state<string[]>([]);
	// Changing it draws the settings again from the saved values, after a save that did not go through.
	let settingsKey = $state(0);
	let queue: Promise<void> = Promise.resolve();

	const model = $derived(live.library?.models.find((entry) => entry.id === id));
	const runtime = $derived(live.models.find((entry) => entry.id === id));
	const status = $derived(runtimeStatus(live.models, id));
	const loaded = $derived(isLoaded(status));
	const vendor = $derived(model ? vendorOf(model) : undefined);
	const maker = $derived(model?.metadata?.maker || model?.metadata?.organization);
	const publisher = $derived(model?.metadata?.repo_owner);
	const relation = $derived(model?.metadata?.source_relation);
	const measured = $derived(model ? measuredSpeed(model, loaded ? live.metrics?.models[id] : undefined) : undefined);
	const metrics = $derived(live.metrics?.models[id]);
	const memory = $derived(live.metrics?.memory.total_bytes ?? 0);
	const params = $derived(model ? paramsOf(model) : undefined);
	const caps = $derived(model ? capabilitiesOf(model) : undefined);
	const quant = $derived(model ? model.metadata?.quant || quantOf(model.path) : '');
	const context = $derived(model?.metadata?.context_length ?? 0);
	const fit = $derived(model ? libraryFit(model, memory, profile?.recommendation).fit : 'ok');
	const engine = $derived(profile?.applied_profile?.worker_engine || profile?.profile.worker_engine || live.status?.engine || '');

	async function refresh() {
		try {
			profile = await api.getModelProfile(id);
			failed = '';
		} catch (reason) {
			failed = errorText(describeError(reason, i18n.locale));
		}
	}

	$effect(() => {
		api.getEngines().then(
			(result) => (engines = result.installed.map((entry) => entry.id)),
			() => (engines = [])
		);
	});

	// The saved settings come again when the model loads or unloads, as "pending" depends on the loaded ones.
	$effect(() => {
		void status;
		untrack(() => void refresh());
	});

	$effect(() => {
		shell.detail = model?.display_name;
		return () => (shell.detail = undefined);
	});

	// When this page saw the load start and end, the state card says how long it took.
	let loadStartedAt = $state(0);
	let loadedAt = $state(0);
	let loadSeconds = $state(0);
	let reloadingSince = 0;
	let previous: string = untrack(() => status);
	$effect(() => {
		const now = status;
		if (now === previous) return;
		if (now === 'loading') loadStartedAt = Date.now();
		if (isLoaded(now) && previous === 'loading') {
			loadedAt = Date.now();
			loadSeconds = loadStartedAt ? Math.round((loadedAt - loadStartedAt) / 100) / 10 : 0;
			if (reloadingSince) {
				toast.show(i18n.t('page.reloaded', { seconds: formatNumber(i18n.locale, (Date.now() - reloadingSince) / 1000) }));
				reloadingSince = 0;
			}
		}
		previous = now;
	});

	// Saves go one after another, each with the revision the previous one returned.
	function save(changes: Partial<ModelProfile>) {
		queue = queue.then(async () => {
			if (!profile) return;
			try {
				profile = await api.saveModelProfile(id, changes, profile.revision);
			} catch (reason) {
				if (reason instanceof ApiError && reason.status === 409) {
					toast.show(i18n.t('page.conflict'), { tone: 'error' });
					await refresh();
				} else {
					toast.show(i18n.t('page.saveFailed', { error: errorText(describeError(reason, i18n.locale)) }), { tone: 'error' });
				}
				settingsKey++;
			}
		});
	}

	async function discard() {
		if (!profile?.applied_profile) return;
		save(profileChanges(profile.profile, profile.applied_profile));
		await queue;
		toast.show(i18n.t('page.discarded'));
	}

	async function reloadNow() {
		try {
			reloadingSince = Date.now();
			profile = await api.applyModel(id);
			toast.show(i18n.t('page.reloading'));
		} catch (reason) {
			reloadingSince = 0;
			actions.error(reason);
		}
	}

	async function defaults() {
		if (!profile) return;
		try {
			profile = await api.resetModelProfile(id, profile.revision);
			settingsKey++;
			toast.show(i18n.t('page.defaultsDone'));
		} catch (reason) {
			actions.error(reason);
		}
	}

	async function applyCache(mib: number) {
		if (profile?.profile.cache_policy !== 'hybrid') {
			toast.show(i18n.t('row.cacheApplyNeedsHybrid'), { tone: 'error' });
			return;
		}
		try {
			save({ cache: mib });
			await queue;
			await api.resizeExpertCache(id, mib);
			toast.show(i18n.t('row.cacheApplied'));
		} catch (reason) {
			actions.error(reason);
		}
	}
</script>

<!-- The head stays in place: the way back, the name, the tags, the path and the buttons. The settings scroll, and the
	 column of how the model loads stays next to them (wave UI-8.2). -->
<section class="page model-page">
	<div class="page-top">
		<div class="page-inner">
			<div class="mhead">
				<BackLink href="#/models" label={i18n.t('page.back')} />
				{#if model}
					<span class={['hex-tile', 'lg', loaded && 'live']} title={model ? makerName(model, vendor) : undefined} aria-hidden="true"><VendorMark {vendor} image={makerImage(model)} custom={userImage(model)} /></span>
					<div class="grow">
						<h1 class="page-title title-row">
							<bdi>{model.display_name}</bdi>
							<IconButton icon="star" class={['star-btn', model.favorite && 'on']} label={i18n.t('model.favorite')} pressed={model.favorite} onclick={() => void actions.favorite(model, !model.favorite)} />
						</h1>
						{#if maker || publisher}
							<div class="model-attribution">
								{#if maker}<span>{i18n.t(relation ? 'artwork.baseBy' : 'artwork.modelBy')} <bdi>{maker}</bdi></span>{/if}
								{#if publisher && (!maker || maker.toLowerCase() !== publisher.toLowerCase() || relation)}
									<span>{i18n.t(relation === 'quantized' ? 'artwork.quantizedBy' : relation ? 'artwork.adaptedBy' : 'artwork.repoBy')} <bdi>{publisher}</bdi></span>
								{/if}
							</div>
						{/if}
						{#key model.id}<ModelImage {model} />{/key}
						<div class="mtags">
							{#if loaded}<span class="pill pill-live"><span class="d"></span>{i18n.t('artwork.loaded')}</span>{/if}
							{#if params?.total}<span class="tag">{params.moe ? (params.active ? i18n.t('model.moeActive', { total: params.total, active: params.active }) : i18n.t('model.moe', { total: params.total })) : i18n.t('model.dense', { total: params.total })}</span>{/if}
							{#if quant}<span class="tag ltr">{quant}</span>{/if}
							{#if context}<span class="tag">{i18n.t('model.ctxTag', { ctx: contextLabel(context) })}</span>{/if}
							<span class="tag ltr">{formatBytes(i18n.locale, model.size_bytes)}</span>
							{#if measured}<span class="tag speed-tag" data-speed>{i18n.t(measured.samples ? 'model.speedMeasured' : 'model.speedNow', { speed: formatNumber(i18n.locale, measured.speed), count: measured.samples })}</span>{/if}
							{#if caps?.vision}<span class="tag">{i18n.t('model.capVision')}</span>{/if}
							{#if caps?.tools}<span class="tag">{i18n.t('model.capTools')}</span>{/if}
							{#if caps?.reasoning}<span class="tag">{i18n.t('model.capReasoning')}</span>{/if}
						</div>
						<!-- The full file name stays in view, since the shown name is shorter; the advanced level shows the whole path. -->
						{#if level.atLeast('advanced')}
							<div class="path-chip"><span>{model.path}</span><IconButton icon="copy" label={i18n.t('page.copyPath')} onclick={() => void actions.copyPath(model.path)} /></div>
						{:else}
							<div class="path-chip file-chip"><span>{fileNameOf(model.path)}</span></div>
						{/if}
					</div>
					<div class="head-actions">
						<!-- "Reload" only for a loaded model; a model that is not loaded gets "Load" in the same place. -->
						{#if loaded}
							<Button icon="refresh" disabled={!model.available} onclick={() => void actions.reload(model)}>{i18n.t('page.reload')}</Button>
						{:else}
							<Button icon="power" disabled={status === 'loading' || !model.available} onclick={() => void actions.load(model)}>{i18n.t('model.load')}</Button>
						{/if}
						<Button variant="primary" icon="chat" onclick={() => actions.chat(model)}>{i18n.t('page.newChat')}</Button>
					</div>
				{:else}
					<h1 class="page-title grow">{i18n.t('screen.models')}</h1>
				{/if}
			</div>
		</div>
	</div>
	<div class="page-split">
		{#if !model}
			<div class="page-inner one">
				{#if live.library}
					<div class="callout info"><Icon name="info" /><div class="grow">{i18n.t('page.notFound')}</div><a class="back" href="#/models">{i18n.t('page.backToLibrary')}</a></div>
				{:else}
					<p class="muted">{i18n.t('library.loading')}</p>
				{/if}
			</div>
		{:else}
			<div class="page-inner mgrid">
				<div class="mcol">
					{#if model.missing}
						<div class="callout err missing">
							<Icon name="alert" />
							<div class="grow"><b>{i18n.t('missing.title', { model: model.display_name })}</b><br />{i18n.t('missing.body')}</div>
							<Button size="sm" icon="folder" onclick={() => void actions.locate(model)}>{i18n.t('model.locate')}</Button>
						</div>
					{/if}
					{#if profile?.pending && loaded}
						<div class="banner" role="status">
							<Icon name="info" /><span class="grow">{i18n.t('page.dirty')}</span>
							<Button size="sm" variant="ghost" onclick={() => void discard()}>{i18n.t('page.discard')}</Button>
							<Button size="sm" variant="primary" onclick={() => void reloadNow()}>{i18n.t('page.reloadNow')}</Button>
						</div>
					{/if}
					{#if failed && !profile}
						<div class="callout err"><Icon name="alert" /><div>{failed}</div></div>
					{:else if profile}
						{#key settingsKey}
							<ModelSettings {model} settings={profile} {loaded} {fit} {engines} onSave={save} onApplyCache={(mib) => void applyCache(mib)} onError={actions.error} />
						{/key}
						<div class="inline-actions defaults"><Button variant="ghost" icon="undo" disabled={!profile.is_override} onclick={() => void defaults()}>{i18n.t('page.defaults')}</Button></div>
					{:else}
						<p class="muted">{i18n.t('library.loading')}</p>
					{/if}
				</div>
				<div class="side-col">
					<ModelSide
						{model}
						{runtime}
						{status}
						{metrics}
						settings={profile}
						memoryBytes={memory}
						{engine}
						{loadStartedAt}
						{loadedAt}
						{loadSeconds}
						onCancel={() => void actions.unload(model).then((ok) => ok && toast.show(i18n.t('page.cancelled')))}
						onLoad={() => void actions.load(model)}
						onUnload={() => void actions.unload(model)}
					/>
				</div>
			</div>
		{/if}
	</div>
</section>

<style>
	.model-attribution { display: flex; flex-wrap: wrap; gap: 4px 12px; color: var(--text-2); font-size: 12px; overflow-wrap: anywhere; }
	.mhead { display: flex; gap: 18px; align-items: flex-start; margin: 0 0 18px; }
	/* The arrow sits on the line of the name. */
	.mhead :global(.back-link) { margin-top: -1px; margin-inline-end: -8px; }
	.grow { flex: 1; min-width: 0; }
	.title-row { display: flex; align-items: center; gap: 10px; }
	.path-chip { display: inline-flex; align-items: center; gap: 6px; font: 12px var(--font-mono); color: var(--text-2); background: var(--surface-2); padding-block: 3px; padding-inline: 8px 4px; border-radius: 7px; direction: ltr; margin-top: 8px; }
	.path-chip :global(.icon-btn) { width: 22px; height: 22px; }
	.file-chip { padding-inline: 8px; }
	.path-chip :global(.icon-btn svg.i) { width: 13px; height: 13px; }
	/* Only the settings scroll. Each column keeps the room of its scroll bar, and a little room for the focus rings. */
	.page-split { flex: 1; min-height: 0; }
	.page-split > .page-inner { height: 100%; padding-block: 0; }
	.one { padding-top: 4px; }
	.mgrid { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 24px; }
	.mcol, .side-col { min-height: 0; overflow: auto; scrollbar-gutter: stable; padding: 4px 4px 56px; margin-inline: -4px; }
	.defaults { margin-top: 20px; }
	.missing { margin-bottom: 16px; align-items: center; }
	.back { color: var(--accent); font-weight: 600; }
	/* A narrow window (200% zoom): one column, the load card under the settings, and the buttons under the name. The two scroll as one. */
	@media (max-width: 999px) {
		.mhead { flex-wrap: wrap; }
		.page-split { overflow: auto; scrollbar-gutter: stable; }
		.page-split > .page-inner { height: auto; padding-bottom: 40px; }
		.mgrid { grid-template-columns: minmax(0, 1fr); }
		.mcol, .side-col { overflow: visible; scrollbar-gutter: auto; padding-bottom: 0; }
	}
	@media (max-height: 539px) {
		.page-split, .mcol, .side-col { overflow: visible; scrollbar-gutter: auto; }
		.page-split > .page-inner { height: auto; padding-bottom: 40px; }
		.mcol, .side-col { padding-bottom: 0; }
	}
</style>
