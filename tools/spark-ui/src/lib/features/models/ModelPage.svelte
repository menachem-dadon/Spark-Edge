<script lang="ts">
	import { untrack } from 'svelte';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { api, ApiError } from '$lib/api/client';
	import type { LibraryModel, ModelProfile, ModelProfileState } from '$lib/api/types';
	import { describeError, errorText } from '$lib/api/errors';
	import { arrive, landAll, leave } from '$lib/design-system/carry';
	import BackLink from '$lib/design-system/components/BackLink.svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import FloatBar from '$lib/design-system/components/FloatBar.svelte';
	import Folded from '$lib/design-system/components/Folded.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import MenuSeparator from '$lib/design-system/components/MenuSeparator.svelte';
	import Waiting from '$lib/design-system/components/Waiting.svelte';
	import { waits } from '$lib/design-system/waiting.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { FADE_MS, pop, rise, springs } from '$lib/design-system/motion';
	import { tip } from '$lib/design-system/tip';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { formatNumber } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useModelActions } from './actions.svelte';
	import { kindHref, kindOf } from './kinds';
	import MemoryBar from './MemoryBar.svelte';
	import ModelAbilities from './ModelAbilities.svelte';
	import ModelImage from './ModelImage.svelte';
	import ModelSampling from './ModelSampling.svelte';
	import ModelSettings from './ModelSettings.svelte';
	import ModelSide from './ModelSide.svelte';
	import RenameModel from './RenameModel.svelte';
	import { libraryFit } from './fit';
	import { fitText, memoryWords } from './fit-words';
	import { isLoaded, measuredSpeed, runtimeStatus } from './model-info';
	import { partsOfHead } from './model-way';
	import { vendorOf } from './vendors';
	import { profileChanges } from './profile';

	interface Props {
		id: string;
	}

	let { id }: Props = $props();
	const i18n = useI18n();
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
	const MIB = 1024 * 1024;
	const fit = $derived(model ? libraryFit(model, memory, { metrics, vramBytes: (profile?.profile.gpu_expert_cache_mib ?? 0) * MIB }) : undefined);
	let renaming = $state<LibraryModel | null>(null);

	// The state beside the name, in a place that fits all of them.
	const states = $derived([i18n.t('side.notLoaded'), i18n.t('model.statusLoading'), i18n.t('model.statusLoaded'), i18n.t('model.statusFailed'), i18n.t('model.statusMissing')]);
	const stateAt = $derived(model?.missing ? 4 : loaded ? 2 : status === 'loading' ? 1 : status === 'failed' ? 3 : 0);
	const stateLook = ['pill-off', 'pill-info', 'pill-live', 'pill-miss', 'pill-miss'] as const;

	// These stand over the folded settings, so a change in them is in sight.
	const MAIN = ['context_mode', 'ctx_size', 'reasoning'];
	const changedInside = $derived.by(() => {
		const [now, usual] = [profile?.profile, profile?.defaults];
		return Boolean(now && usual && (Object.keys(now) as (keyof ModelProfile)[]).some((key) => !MAIN.includes(key) && JSON.stringify(now[key]) !== JSON.stringify(usual[key])));
	});
	const engine = $derived(profile?.applied_profile?.worker_engine || profile?.profile.worker_engine || live.status?.engine || '');

	// Its mark and its name come here from its row in the library, and go back to it. What comes with them clears in its place.
	let head = $state<HTMLElement | null>(null);
	let floors = $state<HTMLElement | null>(null);
	beforeNavigate(({ to }) => {
		if (to?.route.id === '/models/[[id]]' && !to.params?.id) leave(id, partsOfHead(head));
		else landAll();
	});
	afterNavigate(() => {
		if (!arrive(id, partsOfHead(head))) return;
		if (floors) rise(floors, 8, springs.snappy);
		for (const part of head?.querySelectorAll('[data-late]') ?? []) part.animate([{ opacity: 0 }, { opacity: 1 }], FADE_MS);
	});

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

{#snippet settingsOf(part: 'main' | 'more')}
	{#if model && profile && fit}
		{#key settingsKey}
			<ModelSettings {model} {part} settings={profile} {loaded} paging={metrics?.paging} fit={fit.fit} {engines} {lost} onSave={(changes) => save(changes, true)} onApplyCache={(mib) => void applyCache(mib)} onError={actions.error} />
		{/key}
	{/if}
{/snippet}

{#snippet memoryNow()}
	{#if fit}<div class="mini"><span><bdi>{i18n.t(fitText[fit.fit])}</bdi> · <bdi>{memoryWords(fit, i18n.locale, i18n.t)}</bdi></span><MemoryBar {fit} now={loaded ? 1 : 0} /></div>{/if}
{/snippet}

<!-- Three floors. The head stays in place: the way back, the name, the state and the buttons. Under it is what the model can do, how
	 it runs here, its state and the settings that people change often. The other settings fold at the end. -->
<section class="page model-page">
	<div class="page-top">
		<div class="page-inner">
			<div class="mhead" bind:this={head}>
				<BackLink href={model ? kindHref(kindOf(model)) : '#/models'} label={i18n.t('page.back')} />
				{#if model}
					{#key model.id}<ModelImage {model} {vendor} />{/key}
					<div class="grow">
						<h1 class="page-title title-row">
							<bdi>{model.display_name}</bdi>
							<span data-late><IconButton icon="star" class={['star-btn', model.favorite && 'on']} label={i18n.t('model.favorite')} pressed={model.favorite} onclick={() => void actions.favorite(model, !model.favorite)} /></span>
						</h1>
						{#if maker || publisher}
							<div class="model-attribution" data-late>
								{#if maker}<span>{i18n.t(relation ? 'artwork.baseBy' : 'artwork.modelBy')} <bdi>{maker}</bdi></span>{/if}
								{#if publisher && (!maker || maker.toLowerCase() !== publisher.toLowerCase() || relation)}
									<span>{i18n.t(relation === 'quantized' ? 'artwork.quantizedBy' : relation ? 'artwork.adaptedBy' : 'artwork.repoBy')} <bdi>{publisher}</bdi></span>
								{/if}
							</div>
						{/if}
						<div class="mtags" data-late>
							<span class="room state-room" data-room={states.join('\n')}><span class={['pill', stateLook[stateAt]]} data-state={status}><span class="d"></span>{states[stateAt]}</span></span>
							{#if model.purpose}<span class="tag purpose" {...tip(i18n.t(model.purpose === 'rerank' ? 'model.rerankHint' : 'model.embeddingHint'))}>{i18n.t(model.purpose === 'rerank' ? 'model.rerank' : 'model.embedding')}</span>{/if}
							<!-- The speed comes with the first answer of the model. It stands last, in a place that fits it from the start. -->
							<span class="room" data-room={i18n.t('model.speedMeasured', { speed: formatNumber(i18n.locale, 88.8), count: 88 })}>{#if measured}<span class="tag speed-tag" data-speed>{i18n.t(measured.samples ? 'model.speedMeasured' : 'model.speedNow', { speed: formatNumber(i18n.locale, measured.speed), count: measured.samples })}</span>{/if}</span>
						</div>
					</div>
					<div class="head-actions" data-late>
						{#if !model.purpose}<Button variant="primary" icon="chat" onclick={() => actions.chat(model)}>{i18n.t('page.newChat')}</Button>{/if}
						<Menu label={i18n.t('model.moreFor', { model: model.display_name })}>
							{#snippet trigger({ props })}<IconButton {...props} icon="dots" label={i18n.t('model.more')} />{/snippet}
							{#if loaded}<MenuItem icon="refresh" disabled={!model.available} onSelect={() => void actions.reload(model)}>{i18n.t('page.reload')}</MenuItem>{/if}
							<MenuItem icon="undo" disabled={!profile?.is_override} onSelect={() => void defaults()}>{i18n.t('page.defaults')}</MenuItem>
							<MenuItem icon="edit" onSelect={() => setTimeout(() => (renaming = model))}>{i18n.t('model.menuRename')}</MenuItem>
							{#if model.available && !model.missing && !model.purpose}<MenuItem icon="refresh" onSelect={() => void actions.findParts(model)}>{i18n.t('model.menuFindParts')}</MenuItem>{/if}
							{#if !model.missing}<MenuItem icon="folder" onSelect={() => void actions.reveal(model.path)}>{i18n.t('model.menuReveal')}</MenuItem>{/if}
							<MenuSeparator />
							<MenuItem icon="x" onSelect={() => void removeModel(false)}>{i18n.t('model.menuRemove')}</MenuItem>
							{#if !model.missing}<MenuItem icon="trash" danger onSelect={() => void removeModel(true)}>{i18n.t('model.menuDelete')}</MenuItem>{/if}
						</Menu>
					</div>
				{:else}
					<h1 class="page-title grow">{i18n.t('screen.models')}</h1>
				{/if}
			</div>
		</div>
	</div>
	<div class="page-scroll">
		<div class="page-inner" bind:this={floors}>
			{#if !model}
				{#if live.library}
					<div class="callout info"><Icon name="info" /><div class="grow">{i18n.t('page.notFound')}</div><a class="back" href="#/models">{i18n.t('page.backToLibrary')}</a></div>
				{:else}
					<Waiting text={i18n.t('library.loading')} shape={wait.stage === 'shape'} kind="tiles" count={2} height={150} />
				{/if}
			{:else}
				{#if model.missing}
					<div class="callout err missing">
						<Icon name="alert" />
						<div class="grow"><b>{i18n.t('missing.title', { model: model.display_name })}</b><br />{i18n.t('missing.body')}</div>
						<Button size="sm" icon="folder" onclick={() => void actions.locate(model)}>{i18n.t('model.locate')}</Button>
					</div>
				{/if}
				<div class="floor">
					<ModelAbilities {model} {actions} />
					<ModelSide
						{model}
						{runtime}
						{status}
						{metrics}
						settings={profile}
						fit={fit!}
						{engine}
						{loadedAt}
						{loadSeconds}
						onLoad={() => void actions.load(model)}
						onUnload={() => void (status === 'loading' ? actions.stopAndUnload(model.id) : actions.unload(model))}
						onRecover={(how) => void actions.recover(model, how)}
					/>
				</div>
				{#if failed && !profile}
					<div class="callout err failed"><Icon name="alert" /><div>{failed}</div></div>
				{:else if profile && wait.stage !== 'shape'}
					{@render settingsOf('main')}
					<Folded id="model-page" title={i18n.t('page.more')} note={i18n.t('page.moreNote')} mark={changedInside ? i18n.t('page.moreChanged') : undefined} aside={memoryNow}>
						{@render settingsOf('more')}
						{#if !model.purpose}<ModelSampling {model} {bars} />{/if}
					</Folded>
				{:else}
					<div class="failed"><Waiting text={i18n.t('library.loading')} shape={wait.stage === 'shape'} kind="rows" count={2} height={64} /></div>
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
			{/if}
		</div>
	</div>
</section>

<RenameModel bind:model={renaming} {actions} />

<style>
	.model-attribution { display: flex; flex-wrap: wrap; gap: 4px 12px; color: var(--text-2); font-size: 12px; overflow-wrap: anywhere; }
	.mhead { display: flex; gap: 18px; align-items: flex-start; margin: 0 0 18px; }
	/* The arrow sits on the line of the name. */
	.mhead :global(.back-link) { margin-top: -1px; margin-inline-end: -8px; }
	.grow { flex: 1; min-width: 0; }
	.title-row { display: flex; align-items: center; gap: 10px; }
	.mtags { align-items: center; min-height: 24px; }
	/* A place as wide as the longest of its texts, so what stands after it never moves. */
	.room { display: inline-grid; justify-items: start; align-items: center; min-height: 24px; }
	.room::before { content: attr(data-room) / ""; visibility: hidden; height: 0; overflow: hidden; padding-inline: 8px; white-space: pre; font-size: 12px; font-weight: 600; }
	.state-room::before { padding-inline: 10px 23px; }
	.purpose { background: var(--accent-soft); color: var(--accent); }
	.missing { margin-bottom: 16px; align-items: center; }
	.failed { margin-top: 16px; }
	.back { color: var(--accent); font-weight: 600; }
	/* The cards are as tall as the tallest one, and at least as tall as a load needs, so a load moves nothing under them. */
	.floor { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); grid-auto-rows: minmax(340px, auto); gap: 16px; }
	.mini { display: grid; gap: 5px; width: 300px; font-size: 12px; color: var(--text-2); }
	/* A narrow window: the state stands under the two others, with its parts side by side. */
	@media (max-width: 1099px) {
		.floor { grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: minmax(300px, auto) minmax(218px, auto); }
		.floor :global(.state-card) { grid-column: 1 / -1; }
	}
	@media (max-width: 999px) { .mhead { flex-wrap: wrap; } }
	@media (max-width: 719px) {
		.floor { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; grid-auto-rows: auto; }
		.floor :global(.state-card) { min-height: 340px; }
		.mini { display: none; }
		.room:not(.state-room)::before { display: none; }
	}
</style>
