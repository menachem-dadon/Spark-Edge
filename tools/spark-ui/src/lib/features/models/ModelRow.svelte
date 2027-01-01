<script lang="ts">
	import { goto } from '$app/navigation';
	import type { LibraryModel, LoadFailure, ModelCrashes, ModelMetrics, RuntimeStatus } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import ContextMenu from '$lib/design-system/components/ContextMenu.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import MenuSeparator from '$lib/design-system/components/MenuSeparator.svelte';
	import { formatBytes, formatNumber } from '$lib/format';
	import type { ModelNameOptions } from '$lib/state/appearance';
	import { useI18n } from '$lib/state/ui-scope';
	import type { ModelActions } from './actions.svelte';
	import { libraryFit } from './fit';
	import { divisionWords, fitIcon, fitText, memoryWords } from './fit-words';
	import { capabilitiesOf, failureMessage, isLoaded, measuredSpeed, paramsOf } from './model-info';
	import { makerImage, userImage, makerName, vendorOf } from './vendors';
	import VendorMark from '$lib/design-system/components/VendorMark.svelte';
	import OneOf from '$lib/design-system/components/OneOf.svelte';
	import { tip } from '$lib/design-system/tip';
	import PartButton from './PartButton.svelte';
	import MemoryBar from './MemoryBar.svelte';
	import ParamTags from './ParamTags.svelte';
	import { fileNameOf, nameTags } from './model-names';
	import { contextLabel } from './profile';

	interface Props {
		model: LibraryModel;
		status: RuntimeStatus | 'failed';
		// Why the last load failed, when it failed.
		failure?: LoadFailure;
		crashes?: ModelCrashes;
		metrics?: ModelMetrics;
		// How much of a load is done, from 0 to 1.
		loading?: number;
		memoryBytes: number;
		// The background model that writes chat titles.
		helper: boolean;
		view: 'list' | 'grid';
		// Settings > Appearance > Model names.
		names: ModelNameOptions;
		actions: ModelActions;
		onRename: (model: LibraryModel) => void;
		// What the list says about the row (rows.svelte.ts), and the space above it for the rows that are not drawn.
		row?: Record<string, unknown>;
		space?: string;
		// The card starts a line, whatever stands before it (RowWindow.startsLine).
		startsLine?: boolean;
	}

	let { model, status, failure, crashes, metrics, loading = 0, memoryBytes, helper, view, names, actions, onRename, row = {}, space, startsLine = false }: Props = $props();
	const i18n = useI18n();

	const href = $derived(`#/models/${encodeURIComponent(model.id)}`);
	const loaded = $derived(isLoaded(status));
	const vendor = $derived(vendorOf(model));
	const params = $derived(paramsOf(model));
	const caps = $derived(capabilitiesOf(model));
	const name = $derived(names.fullName ? fileNameOf(model.path) : model.display_name);
	const tags = $derived(nameTags(model, name));
	// The full file name on hover, since the shown name is shorter (wave UI-8.4).
	const fileTitle = $derived(i18n.t('model.fileTitle', { file: fileNameOf(model.path) }));
	const context = $derived(model.metadata?.context_length ?? 0);
	const fit = $derived(libraryFit(model, memoryBytes, { metrics: loaded ? metrics : undefined }));
	const divided = $derived(divisionWords(fit, i18n.t));
	// The average of earlier requests, also when the model is not loaded (wave UI-8.4).
	const measured = $derived(measuredSpeed(model, loaded ? metrics : undefined));
	const speed = $derived(measured?.speed);
	const speedTitle = $derived(measured?.samples ? i18n.t('model.speedSamples', { count: measured.samples }) : undefined);
	const failureTitle = $derived.by(() => {
		if (status !== 'failed') return undefined;
		const message = failureMessage(failure, crashes);
		return i18n.t(message.key, message.params);
	});
</script>

<!-- The actions of the "..." menu, also on a right click on the row (wave UI-8.2). -->
{#snippet items()}
	{#if !model.missing}<MenuItem icon="settings" onSelect={() => void goto(href)}>{i18n.t('model.menuPage')}</MenuItem>{/if}
	<MenuItem icon="edit" onSelect={() => setTimeout(() => onRename(model))}>{i18n.t('model.menuRename')}</MenuItem>
	{#if loaded}<MenuItem icon="power" onSelect={() => void actions.unload(model)}>{i18n.t('side.unload')}</MenuItem>{/if}
	{#if model.available && !model.missing && !model.purpose}<MenuItem icon="refresh" onSelect={() => void actions.findParts(model)}>{i18n.t('model.menuFindParts')}</MenuItem>{/if}
	{#if !model.missing}<MenuItem icon="folder" onSelect={() => void actions.reveal(model.path)}>{i18n.t('model.menuReveal')}</MenuItem>{/if}
	<MenuItem icon="copy" onSelect={() => void actions.copyPath(model.path)}>{i18n.t('model.menuCopyPath')}</MenuItem>
	<MenuSeparator />
	<MenuItem icon="x" onSelect={() => void actions.remove(model)}>{i18n.t('model.menuRemove')}</MenuItem>
	{#if !model.missing}<MenuItem icon="trash" danger onSelect={() => void actions.deleteForever(model)}>{i18n.t('model.menuDelete')}</MenuItem>{/if}
{/snippet}

<ContextMenu label={i18n.t('model.moreFor', { model: model.display_name })} focusable={false}>
{#snippet target({ props })}
<div {...props} {...row} class={view === 'list' ? 'mrow' : 'mcard'} data-model={model.id} style:margin-block-start={space} style:grid-column-start={startsLine ? 1 : undefined}>
	<span class="hex-tile" {...tip(makerName(model, vendor))} aria-hidden="true"><VendorMark {vendor} image={makerImage(model)} custom={userImage(model)} /></span>
	<div class="who">
		<div class="mname" data-model-name>
			{#if model.missing}<bdi {...tip(fileTitle)}>{name}</bdi>{:else}<a class="row-link" {href} {...tip(fileTitle)}><bdi>{name}</bdi></a>{/if}
			{#if helper}<LevelGate min="advanced"><span class="pill pill-helper">{i18n.t('model.helper')}</span></LevelGate>{/if}
		</div>
		<div class="mtags">
			{#if model.purpose}<span class="tag purpose" {...tip(i18n.t(model.purpose === 'rerank' ? 'model.rerankHint' : 'model.embeddingHint'))}>{i18n.t(model.purpose === 'rerank' ? 'model.rerank' : 'model.embedding')}</span>{/if}
			<ParamTags {params} />
			{#if names.quant && tags.quant}<span class="tag ltr">{tags.quant}</span>{/if}
			{#if context}<span class="tag">{i18n.t('model.ctxTag', { ctx: contextLabel(context) })}</span>{/if}
			{#if names.org && tags.org}<span class="tag ltr" {...tip(i18n.t('model.org'))}>{tags.org}</span>{/if}
			{#if names.allTags}{#each tags.aliases as alias (alias)}<span class="tag ltr">{alias}</span>{/each}{/if}
			<span class="tag ltr">{formatBytes(i18n.locale, model.size_bytes)}</span>
		</div>
	</div>
	<div class="caps">
		{#if names.capabilities && caps.vision}<span class="cap vision" data-tip={i18n.t('model.capVision')}><Icon name="eye" /><span class="sr-only">{i18n.t('model.capVision')}</span></span>{/if}
		{#if names.capabilities && caps.audio}<span class="cap audio" data-tip={i18n.t('model.capAudio')}><Icon name="mic" /><span class="sr-only">{i18n.t('model.capAudio')}</span></span>{/if}
		{#if model.part}<PartButton {model} small />{/if}
		{#if names.capabilities && caps.tools}<span class="cap tools" data-tip={i18n.t('model.capTools')}><Icon name="tool" /><span class="sr-only">{i18n.t('model.capTools')}</span></span>{/if}
		{#if names.capabilities && caps.reasoning}<span class="cap reasoning" data-tip={i18n.t('model.capReasoning')}><Icon name="brain" /><span class="sr-only">{i18n.t('model.capReasoning')}</span></span>{/if}
		{#if names.capabilities && caps.mtp}<LevelGate min="advanced"><span class="cap mtp" data-tip={i18n.t('model.tagMtp')}><Icon name="bolt" /><span class="sr-only">{i18n.t('model.capMtp')}</span></span></LevelGate>{/if}
	</div>
	<div class={['fit', model.missing && 'gone']}>
		{#if model.folder_missing}
			<span class="muted note" {...tip(i18n.t('model.folderMissingHint'))}><Icon name="drive" />{i18n.t('model.folderMissing')}</span>
		{:else if model.missing}
			<span class="muted note" {...tip(i18n.t('model.fileMissingHint'))}><Icon name="alert" />{i18n.t('model.fileMissing')}</span>
		{:else if !model.available && model.error}
			<span class="muted note">{i18n.t('model.fileBroken', { error: model.error })}</span>
		{:else}
			<div class="says"><span class={['fit-tag', fit.fit]}><Icon name={fitIcon[fit.fit]} />{i18n.t(fitText[fit.fit])}</span><span>{memoryWords(fit, i18n.locale, i18n.t)}</span></div>
			<MemoryBar {fit} now={loaded ? 1 : status === 'loading' ? loading : 0} />
			<!-- The line is always here, because a model that works gets its speed in it, and the row must not grow then. -->
			<div class="says line">{#if speed}<span {...tip(speedTitle)}>{i18n.t('model.speedAbout', { speed: formatNumber(i18n.locale, speed) })}</span>{/if}{#if divided}<span class="divided">{divided}</span>{/if}</div>
		{/if}
	</div>
	<!-- A missing file has one message, in the wide column before this one. -->
	{#if !model.missing}<span class="state">
		{#if loaded}
			<span class="pill pill-live"><span class="d"></span>{i18n.t('model.statusLoaded')}</span>
		{:else if status === 'loading'}
			<span class="pill pill-info"><span class="d"></span>{i18n.t('model.statusLoading')}</span>
		{:else if status === 'failed'}
			<span class="pill pill-miss" {...tip(failureTitle)}><Icon name="alert" />{i18n.t(failure?.crashed || crashes ? 'side.crashed' : 'model.statusFailed')}</span>
		{/if}
	</span>{/if}
	<div class="mrow-actions">
		{#if model.missing}
			<Button size="sm" icon="folder" onclick={() => void actions.locate(model)}>{i18n.t('model.locate')}</Button>
		{:else}
			<!-- Only a loaded model can chat at once. The place stays, so the row does not move when a model loads. -->
			<span class="chat-slot">{#if loaded && !model.purpose}<IconButton size="sm" icon="chat" label={i18n.t('model.chatWith', { model: model.display_name })} onclick={() => actions.chat(model)} />{/if}</span>
			<IconButton size="sm" icon="star" class={['star-btn', model.favorite && 'on']} label={i18n.t('model.favorite')} pressed={model.favorite} onclick={() => void actions.favorite(model, !model.favorite)} />
			<!-- Load, stop and unload share one place and one width, so nothing moves when the state changes. -->
			{#if model.purpose && !loaded && status !== 'loading'}
				<span class="by-itself" {...tip(i18n.t(model.purpose === 'rerank' ? 'model.rerankHint' : 'model.embeddingHint'))}>{i18n.t('model.byItself')}</span>
			{:else}
			<Button size="sm" class="swap-btn" disabled={status !== 'loading' && !loaded && !model.available} onclick={() => void (status === 'loading' ? actions.stopAndUnload(model.id) : loaded ? actions.unload(model) : actions.load(model))}>
				<OneOf icons={['power', 'x', 'power']} texts={[i18n.t('model.load'), i18n.t('model.stopLoad'), i18n.t('side.unload')]} shown={status === 'loading' ? 1 : loaded ? 2 : 0} />
			</Button>
			{/if}
		{/if}
		<Menu label={i18n.t('model.moreFor', { model: model.display_name })}>
			{#snippet trigger({ props })}<IconButton {...props} size="sm" icon="dots" label={i18n.t('model.more')} />{/snippet}
			{@render items()}
		</Menu>
	</div>
</div>
{/snippet}
{@render items()}
</ContextMenu>

<style>
	.mrow { position: relative; display: grid; grid-template-columns: 44px minmax(200px, 1fr) 164px minmax(170px, 1.25fr) 104px auto; align-items: center; gap: 16px; padding-block: 12px; padding-inline: 14px 16px; background: var(--surface); border: 1px solid var(--border); border-block-start: 1px solid var(--line-soft); border-block-end: 0; text-align: start; width: 100%; transition: background var(--m-fast); }
	:global(:where(:not([data-scrolls]))) > .mrow:hover { background: var(--inner); }
	:global(:where(:not([data-scrolls]))) > .mcard:hover { border-color: var(--control-border); }
	/* The whole row opens the model page through its name link (one interactive target, no nested buttons). */
	.row-link { font: inherit; color: inherit; text-align: start; text-decoration: none; }
	.row-link::after { content: ""; position: absolute; inset: 0; cursor: pointer; }
	.row-link:focus-visible { outline: none; }
	.row-link:focus-visible::after { outline: 2px solid var(--focus); outline-offset: -3px; border-radius: var(--r-s); }
	.caps, .mrow-actions, .mname :global(.pill) { position: relative; z-index: 1; }
	.who { min-width: 0; }
	/* The column takes five signs, or the button that adds a part next to three. */
	.caps { display: flex; flex-wrap: wrap; gap: 6px; }
	.caps .cap { flex: none; width: 28px; height: 28px; }
	.caps .cap :global(svg.i) { width: 15px; height: 15px; }
	.fit { display: grid; gap: 6px; }
	.says { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 2px 8px; font-size: 12px; line-height: 1.4; color: var(--text-2); font-variant-numeric: tabular-nums; }
	.line { min-height: 1lh; }
	.divided { margin-inline-start: auto; }
	.note { display: flex; align-items: center; gap: 6px; font-size: 13px; }
	.by-itself { width: 86px; font-size: 12px; line-height: 1.35; text-align: center; color: var(--text-2); }
	.note :global(svg.i) { width: 15px; height: 15px; flex: none; }
	/* The message of a missing file also takes the empty place of the status. */
	@media (min-width: 1100px) { .mrow > .gone { grid-column: span 2; } }
	.purpose { background: var(--accent-soft); color: var(--accent); }
	.chat-slot { display: inline-block; width: var(--h-s); height: var(--h-s); flex: none; }
	.pill-miss :global(svg.i) { width: 13px; height: 13px; }

	/* Grid view: the same parts as a card. */
	.mcard { position: relative; display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-areas: "tile who" "caps caps" "fit fit" "state actions"; gap: 12px 14px; align-items: center; padding: 16px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-m); transition: border-color var(--m-fast); }
	.mcard > .hex-tile { grid-area: tile; }
	.mcard > .who { grid-area: who; }
	.mcard > .caps { grid-area: caps; min-height: 28px; }
	.mcard > .fit { grid-area: fit; }
	.mcard > .state { grid-area: state; }
	.mcard > .mrow-actions { grid-area: actions; }
	/* A narrow window (200% zoom): the row takes two lines, so nothing goes past its edge. */
	@media (max-width: 1099px) {
		.mrow { grid-template-columns: 44px auto minmax(0, 1fr) auto; grid-template-areas: "tile who who state" "tile caps fit actions"; row-gap: 10px; }
		.mrow > .hex-tile { grid-area: tile; }
		.mrow > .who { grid-area: who; }
		.mrow > .caps { grid-area: caps; }
		.mrow > .fit { grid-area: fit; }
		.mrow > .state { grid-area: state; justify-self: end; }
		.mrow > .mrow-actions { grid-area: actions; }
	}
</style>
