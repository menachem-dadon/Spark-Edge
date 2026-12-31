<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { api, ApiError } from '$lib/api/client';
	import type { ModelProfile, ModelProfileState } from '$lib/api/types';
	import { describeError, errorText } from '$lib/api/errors';
	import BackLink from '$lib/design-system/components/BackLink.svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import FloatBar from '$lib/design-system/components/FloatBar.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import OneOf from '$lib/design-system/components/OneOf.svelte';
	import Waiting from '$lib/design-system/components/Waiting.svelte';
	import { waits } from '$lib/design-system/waiting.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { pop } from '$lib/design-system/motion';
	import { tip } from '$lib/design-system/tip';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { formatBytes, formatNumber } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n, useLevel } from '$lib/state/ui-scope';
	import { useModelActions } from './actions.svelte';
	import { kindHref, kindOf } from './kinds';
	import ModelImage from './ModelImage.svelte';
	import ModelSampling from './ModelSampling.svelte';
	import ModelSettings from './ModelSettings.svelte';
	import ModelSide from './ModelSide.svelte';
	import ParamTags from './ParamTags.svelte';
	import { libraryFit } from './fit';
	import { capabilitiesOf, isLoaded, measuredSpeed, paramsOf, quantOf, runtimeStatus } from './model-info';
	import { vendorOf } from './vendors';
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
	const wait = waits(() => !live.library || (profile === null && !failed));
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
	const fit = $derived(model ? libraryFit(model, memory, { metrics }).fit : 'ok');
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
				toast.say(i18n.t('page.reloaded', { seconds: formatNumber(i18n.locale, (Date.now() - reloadingSince) / 1000) }));
				reloadingSince = 0;
			}
		}
		previous = now;
	});

	let bars = $state<HTMLElement | null>(null);
	// In the settings an error shows in the row that was changed, and elsewhere as a notice.
	let lost = $state.raw<{ changes: Partial<ModelProfile>; why: string } | null>(null);
	// Saves go one after another, each with the revision the previous one returned.
	function save(changes: Partial<ModelProfile>, inRow = false): Promise<boolean> {
		const done = queue.then(async () => {
			if (!profile) return false;
			try {
				profile = await api.saveModelProfile(id, changes, profile.revision);
				lost = null;
				return true;
			} catch (reason) {
				const conflict = reason instanceof ApiError && reason.status === 409;
				const why = conflict ? i18n.t('page.conflict') : i18n.t('page.saveFailed', { error: errorText(describeError(reason, i18n.locale)) });
				if (inRow) lost = { changes, why };
				else toast.show(why, { tone: 'error' });
				if (conflict) await refresh();
				settingsKey++;
				return false;
			}
		});
		queue = done.then(() => undefined);
		return done;
	}

	async function discard() {
		if (!profile?.applied_profile) return;
		if (await save(profileChanges(profile.profile, profile.applied_profile))) toast.say(i18n.t('page.discarded'));
	}

	async function reloadNow() {
		try {
			reloadingSince = Date.now();
			profile = await api.applyModel(id);
			toast.say(i18n.t('page.reloading'));
		} catch (reason) {
			reloadingSince = 0;
			actions.error(reason);
		}
	}

	// Out of the library, or off the drive for good. The page has nothing to show afterwards.
	async function removeModel(forGood: boolean) {
		if (!model) return;
		const href = kindHref(kindOf(model));
		if (forGood ? await actions.deleteForever(model) : await actions.remove(model)) void goto(href);
	}

	async function defaults() {
		if (!profile) return;
		try {
			profile = await api.resetModelProfile(id, profile.revision);
			settingsKey++;
			toast.say(i18n.t('page.defaultsDone'));
		} catch (reason) {
			actions.error(reason);
		}
	}

	async function applyCache(mib: number) {
		// The size is saved first, so the next load has it too. A save that did not go through said so already.
		await queue;
		if (profile?.profile.cache !== mib) return;
		try {
			profile = await api.resizeExpertCache(id, mib);
			toast.say(i18n.t('row.cacheApplied'));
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
				<BackLink href={model ? kindHref(kindOf(model)) : '#/models'} label={i18n.t('page.back')} />
				{#if model}
					{#key model.id}<ModelImage {model} {vendor} />{/key}
					<div class="grow">
						<h1 class="page-title title-row">
							<bdi>{model.display_name}</bdi>
							<IconButton icon="star" class={['star-btn', model.favorite && 'on']} label={i18n.t('model.favorite')} pressed={model.favorite} onclick={() => void actions.favorite(model, !model.favorite)} />
							<!-- Its place is kept, because a long name in a narrow window would take one more line when it comes. -->
							<span class={['pill pill-live', !loaded && 'off']} aria-hidden={!loaded}><span class="d"></span>{i18n.t('artwork.loaded')}</span>
						</h1>
						{#if maker || publisher}
							<div class="model-attribution">
								{#if maker}<span>{i18n.t(relation ? 'artwork.baseBy' : 'artwork.modelBy')} <bdi>{maker}</bdi></span>{/if}
								{#if publisher && (!maker || maker.toLowerCase() !== publisher.toLowerCase() || relation)}
									<span>{i18n.t(relation === 'quantized' ? 'artwork.quantizedBy' : relation ? 'artwork.adaptedBy' : 'artwork.repoBy')} <bdi>{publisher}</bdi></span>
								{/if}
							</div>
						{/if}
						<div class="mtags">
							{#if model.purpose}<span class="tag purpose" {...tip(i18n.t(model.purpose === 'rerank' ? 'model.rerankHint' : 'model.embeddingHint'))}>{i18n.t(model.purpose === 'rerank' ? 'model.rerank' : 'model.embedding')}</span>{/if}
							{#if params}<ParamTags {params} />{/if}
							{#if quant}<span class="tag ltr">{quant}</span>{/if}
							{#if context}<span class="tag">{i18n.t('model.ctxTag', { ctx: contextLabel(context) })}</span>{/if}
							<span class="tag ltr">{formatBytes(i18n.locale, model.size_bytes)}</span>
							{#if caps?.vision}<span class="tag">{i18n.t('model.capVision')}</span>{/if}
							{#if caps?.audio}<span class="tag">{i18n.t('model.capAudio')}</span>{/if}
							{#if caps?.tools}<span class="tag">{i18n.t('model.capTools')}</span>{/if}
							{#if caps?.reasoning}<span class="tag">{i18n.t('model.capReasoning')}</span>{/if}
							<!-- The speed comes with the first answer of the model. It stands last, in a place that fits it from the start. -->
							<span class="speed-place" data-room={i18n.t('model.speedMeasured', { speed: formatNumber(i18n.locale, 88.8), count: 88 })}>{#if measured}<span class="tag speed-tag" data-speed>{i18n.t(measured.samples ? 'model.speedMeasured' : 'model.speedNow', { speed: formatNumber(i18n.locale, measured.speed), count: measured.samples })}</span>{/if}</span>
						</div>
						<!-- The full file name stays in view, since the shown name is shorter; the advanced level shows the whole path. -->
						{#if level.atLeast('advanced')}
							<div class="path-chip"><span>{model.path}</span><IconButton icon="copy" label={i18n.t('page.copyPath')} onclick={() => void actions.copyPath(model.path)} /></div>
						{:else}
							<div class="path-chip file-chip"><span>{fileNameOf(model.path)}</span></div>
						{/if}
					</div>
					<div class="head-actions">
						<!-- Load, stop and load again share one place and one width. A model that loads by itself when a program asks for it has only "stop". -->
						<Button class={[model.purpose && status !== 'loading' && 'no-load']} disabled={status !== 'loading' && !model.available} onclick={() => void (status === 'loading' ? actions.stopAndUnload(model.id) : loaded ? actions.reload(model) : actions.load(model))}>
							<OneOf icons={['power', 'x', 'refresh']} texts={[i18n.t('model.load'), i18n.t('model.stopLoad'), i18n.t('page.reload')]} shown={status === 'loading' ? 1 : loaded ? 2 : 0} />
						</Button>
						{#if !model.purpose}<Button variant="primary" icon="chat" onclick={() => actions.chat(model)}>{i18n.t('page.newChat')}</Button>{/if}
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
					<Waiting text={i18n.t('library.loading')} shape={wait.stage === 'shape'} kind="tiles" count={2} height={150} />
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
					{#if failed && !profile}
						<div class="callout err"><Icon name="alert" /><div>{failed}</div></div>
					{:else if profile && wait.stage !== 'shape'}
						{#key settingsKey}
							<ModelSettings {model} settings={profile} {loaded} paging={metrics?.paging} {fit} {engines} {lost} onSave={(changes) => save(changes, true)} onApplyCache={(mib) => void applyCache(mib)} onError={actions.error} />
						{/key}
						{#if !model.purpose}<ModelSampling {model} {bars} />{/if}
						<div class="inline-actions defaults">
							<Button variant="ghost" icon="undo" disabled={!profile.is_override} onclick={() => void defaults()}>{i18n.t('page.defaults')}</Button>
							<div class="leave">
								<Button variant="ghost" icon="x" onclick={() => void removeModel(false)}>{i18n.t('model.menuRemove')}</Button>
								{#if !model.missing}<Button variant="ghost" class="for-good" icon="trash" onclick={() => void removeModel(true)}>{i18n.t('model.menuDelete')}</Button>{/if}
							</div>
						</div>
					{:else}
						<Waiting text={i18n.t('library.loading')} shape={wait.stage === 'shape'} kind="rows" count={5} height={64} />
					{/if}
					<FloatBar bind:host={bars}>
						{#if profile?.pending && loaded}
							<div class="banner" role="status" in:pop out:pop>
								<Icon name="info" /><span class="grow">{i18n.t('page.dirty')}</span>
								<Button size="sm" variant="ghost" onclick={() => void discard()}>{i18n.t('page.discard')}</Button>
								<Button size="sm" variant="primary" onclick={() => void reloadNow()}>{i18n.t('page.reloadNow')}</Button>
							</div>
						{/if}
					</FloatBar>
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
						{loadedAt}
						{loadSeconds}
						onCancel={() => void actions.unload(model).then((ok) => ok && toast.say(i18n.t('page.cancelled')))}
						onLoad={() => void actions.load(model)}
						onUnload={() => void actions.unload(model)}
						onRecover={(how) => void actions.recover(model, how)}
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
	.title-row .pill { flex: none; }
	.off { visibility: hidden; }
	.speed-place { display: inline-grid; justify-items: start; }
	.speed-place > .tag, .speed-place::before { grid-area: 1 / 1; }
	.speed-place::before { content: attr(data-room); visibility: hidden; padding: 1px 8px; white-space: nowrap; }
	.head-actions > :global(.no-load) { visibility: hidden; }
	.path-chip { display: inline-flex; align-items: center; gap: 6px; font: 12px var(--font-mono); color: var(--text-2); background: var(--surface-2); padding-block: 3px; padding-inline: 8px 4px; border-radius: var(--r-s); direction: ltr; margin-top: 8px; }
	.path-chip :global(.icon-btn) { width: 24px; height: 24px; }
	.file-chip { padding-inline: 8px; }
	.path-chip :global(.icon-btn svg.i) { width: 13px; height: 13px; }
	.one { padding-top: 4px; }
	.defaults { margin-top: 20px; flex-wrap: wrap; }
	.leave { display: flex; flex-wrap: wrap; gap: 8px; margin-inline-start: auto; }
	.leave :global(.for-good) { color: var(--danger); }
	.missing { margin-bottom: 16px; align-items: center; }
	.back { color: var(--accent); font-weight: 600; }
	/* A narrow window (200% zoom): one column, the load card under the settings, and the buttons under the name. The two scroll as one. */
	@media (max-width: 999px) {
		.mhead { flex-wrap: wrap; }
		.page-split { overflow: auto; scrollbar-gutter: stable; }
		.page-split > .page-inner { height: auto; padding-bottom: 40px; }
		.mgrid { grid-template-columns: minmax(0, 1fr); }
		.mcol, .side-col { overflow: visible; scrollbar-gutter: auto; --end: 0px; }
	}
</style>
