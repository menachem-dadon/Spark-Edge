<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '$lib/api/client';
	import type { Catalog, CatalogFile, DownloadSettings, SearchModel } from '$lib/api/types';
	import { describeError, errorText } from '$lib/api/errors';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { formatBytes } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { ModelActions } from './actions.svelte';
	import { formatParams, initialOf, recommendedFile, sizeFit, type Fit } from './model-info';

	interface Props {
		actions: ModelActions;
	}

	let { actions }: Props = $props();
	const i18n = useI18n();
	const live = useLive();
	const toast = useToast();
	const uid = $props.id();

	type Details = { state: 'loading' } | { state: 'ready'; catalog: Catalog } | { state: 'failed'; error: string };

	let settings = $state<DownloadSettings | null>(null);
	let query = $state('');
	let link = $state('');
	let results = $state<SearchModel[] | null>(null);
	let searching = $state(false);
	let details = $state<Record<string, Details>>({});
	let chosen = $state<Record<string, string>>({});
	let searchError = $state('');
	let sequence = 0;

	const memory = $derived(live.metrics?.memory.total_bytes ?? 0);
	const off = $derived(settings?.huggingface === false);
	const fitText: Record<Fit, 'model.fitOk' | 'model.fitTight' | 'model.fitSsd' | 'model.fitSlow'> = { ok: 'model.fitOk', tight: 'model.fitTight', ssd: 'model.fitSsd', slow: 'model.fitSlow' };
	const fitClass: Record<Fit, string> = { ok: 'fit-ok', tight: 'fit-tight', ssd: 'fit-ssd', slow: 'fit-tight' };
	const compact = new Intl.NumberFormat('en-US', { notation: 'compact' });

	$effect(() => {
		api.getDownloadSettings().then(
			(value) => (settings = value),
			() => (settings = null)
		);
	});

	// Searches a moment after the typing stops, and shows only the answer of the last search.
	$effect(() => {
		const text = query.trim();
		if (off || text.length < 2) {
			results = null;
			searching = false;
			return;
		}
		const id = ++sequence;
		searching = true;
		const timer = setTimeout(async () => {
			try {
				const found = (await api.searchModels(text)).models;
				if (id !== sequence) return;
				searchError = '';
				results = found;
				void loadDetails(found.slice(0, 8));
			} catch (reason) {
				if (id === sequence) searchError = errorText(describeError(reason, i18n.locale));
			} finally {
				if (id === sequence) searching = false;
			}
		}, 400);
		return () => clearTimeout(timer);
	});

	// The file lists come one by one, so the first results fill in first.
	async function loadDetails(models: SearchModel[]) {
		for (const model of models) {
			if (details[model.id]) continue;
			details[model.id] = { state: 'loading' };
			try {
				const catalog = await api.getCatalog(model.id);
				details[model.id] = { state: 'ready', catalog };
				const best = recommendedFile(catalog.files, catalog.moe, memory);
				if (best && !chosen[model.id]) chosen[model.id] = best.name;
			} catch (reason) {
				details[model.id] = { state: 'failed', error: errorText(describeError(reason, i18n.locale)) };
			}
		}
	}

	function selected(model: SearchModel, catalog: Catalog): CatalogFile | undefined {
		return catalog.files.find((file) => file.name === chosen[model.id]) ?? catalog.files[0];
	}

	// A vision model downloads with its projector (mmproj), so it can read images at once.
	function projectorOf(catalog: Catalog): string[] {
		if (!catalog.supports_vision || catalog.projectors.length === 0) return [];
		const preferred = catalog.projectors.find((item) => /f16/i.test(item.name)) ?? catalog.projectors[0];
		return preferred ? [preferred.url] : [];
	}

	async function download(url: string, extra: string[] = []) {
		try {
			live.apply('downloads', await api.addDownload(url, extra));
			toast.show(i18n.t('discover.started'));
			return true;
		} catch (reason) {
			actions.error(reason);
			return false;
		}
	}

	async function downloadLink() {
		const url = link.trim();
		if (url && (await download(url))) link = '';
	}

	function tags(catalog: Catalog): string[] {
		const list: string[] = [];
		if (catalog.params) list.push(catalog.moe ? i18n.t('model.moe', { total: formatParams(catalog.params) }) : i18n.t('model.dense', { total: formatParams(catalog.params) }));
		if (catalog.supports_vision) list.push(i18n.t('model.capVision'));
		if (catalog.supports_tools) list.push(i18n.t('model.capTools'));
		return list;
	}
</script>

{#if off}
	<div class="callout info off">
		<Icon name="info" />
		<div class="grow">{i18n.t('discover.off')}</div>
		<Button size="sm" onclick={() => void goto('#/settings/storage')}>{i18n.t('discover.turnOn')}</Button>
	</div>
{/if}
<div class="toolbar">
	<TextField search placeholder={i18n.t('discover.search')} aria-label={i18n.t('discover.search')} disabled={off} bind:value={query} />
	<span class="muted note">{i18n.t('discover.note', { memory: formatBytes(i18n.locale, memory) })}</span>
</div>
<div class="fld link">
	<label class="lbl" for="{uid}-link">{i18n.t('discover.link')}</label>
	<div class="input-row">
		<TextField id="{uid}-link" variant="mono" placeholder={i18n.t('discover.linkPlaceholder')} aria-describedby="{uid}-hint" disabled={off} bind:value={link} onkeydown={(event) => event.key === 'Enter' && void downloadLink()} />
		<Button icon="download" disabled={off || !link.trim()} onclick={() => void downloadLink()}>{i18n.t('discover.download')}</Button>
	</div>
	<div class="hint" id="{uid}-hint">{i18n.t('discover.linkHint')}</div>
</div>

<div aria-live="polite">
	{#if searchError}
		<p class="callout err"><Icon name="alert" /><span>{searchError}</span></p>
	{:else if searching && !results}
		<p class="muted">{i18n.t('discover.searching')}</p>
	{:else if results && results.length === 0}
		<p class="muted">{i18n.t('discover.empty')}</p>
	{:else if !results && !off}
		<p class="muted">{i18n.t('discover.start')}</p>
	{/if}
</div>

{#if results && results.length > 0}
	<div class="model-list">
		{#each results as model (model.id)}
			{@const info = details[model.id]}
			<div class="result" data-repo={model.id}>
				<span class="hex-tile" aria-hidden="true">{initialOf(model.id.split('/').pop() ?? model.id)}</span>
				<div>
					<div class="mname"><bdi>{model.id}</bdi></div>
					<div class="mtags">
						{#if info?.state === 'ready'}{#each tags(info.catalog) as tag, index (index)}<span class="tag">{tag}</span>{/each}{/if}
						<span class="tag ltr">{i18n.t('discover.downloads', { count: compact.format(model.downloads) })}</span>
						{#if info?.state === 'ready' && info.catalog.gated}<span class="tag gated" title={i18n.t('discover.gatedHint')}><Icon name="lock" />{i18n.t('discover.gated')}</span>{/if}
					</div>
					{#if info?.state === 'ready' && (info.catalog.access === 'account' || info.catalog.access === 'terms')}
						<div class="callout warn access" data-access={info.catalog.access}>
							<Icon name="lock" />
							<div class="grow">{i18n.t(info.catalog.access === 'account' ? 'access.account' : 'access.terms')}</div>
							<div class="access-actions">
								<Button size="sm" href={info.catalog.model_card_url}>{i18n.t('access.page')}</Button>
								{#if info.catalog.access === 'account'}<Button size="sm" onclick={() => void goto('#/settings/storage')}>{i18n.t('access.connect')}</Button>{/if}
							</div>
						</div>
					{/if}
					{#if !info || info.state === 'loading'}
						<div class="muted small">{i18n.t('discover.loadingFiles')}</div>
					{:else if info.state === 'failed'}
						<div class="muted small">{i18n.t('discover.filesFailed', { error: info.error })}</div>
					{:else if info.catalog.files.length === 0}
						<div class="muted small">{i18n.t('discover.noFiles')}</div>
					{:else}
						{@const best = recommendedFile(info.catalog.files, info.catalog.moe, memory)}
						<div class="files" role="group" aria-label={i18n.t('discover.files')}>
							{#each info.catalog.files as file (file.name)}
								{@const fit = sizeFit(file.size_bytes, info.catalog.moe, memory)}
								<button type="button" class="file-opt" aria-pressed={selected(model, info.catalog)?.name === file.name} onclick={() => (chosen[model.id] = file.name)}>
									<bdi>{i18n.t('discover.file', { quant: file.quant || file.name, size: formatBytes(i18n.locale, file.size_bytes) })}</bdi>
									<span class={['fit-label', fitClass[fit]]}>{i18n.t(fitText[fit])}</span>
									{#if best?.name === file.name}<span class="muted">{i18n.t('discover.recommended')}</span>{/if}
								</button>
							{/each}
						</div>
					{/if}
				</div>
				{#if info?.state === 'ready' && info.catalog.files.length > 0}
					{@const file = selected(model, info.catalog)}
					<Button variant="primary" icon="download" disabled={!file || info.catalog.access === 'account' || info.catalog.access === 'terms'} onclick={() => file && void download(file.url, projectorOf(info.catalog))}>{i18n.t('discover.download')}</Button>
				{:else}
					<span></span>
				{/if}
			</div>
		{/each}
	</div>
{/if}

<style>
	.toolbar :global(.search) { width: 420px; }
	.note { font-size: 12.5px; }
	.link { margin: 0 0 14px; max-width: 720px; }
	.fld { display: grid; gap: 6px; }
	.lbl { font-size: 13px; font-weight: 600; }
	.hint { font-size: 12px; color: var(--text-2); line-height: 1.55; }
	.small { font-size: 12.5px; margin-top: 8px; }
	.off { margin-top: 16px; align-items: center; }
	.gated { display: inline-flex; align-items: center; gap: 4px; color: var(--warning); }
	.gated :global(svg.i) { width: 13px; height: 13px; }
	.access { margin-top: 8px; align-items: center; flex-wrap: wrap; }
	.access-actions { display: flex; gap: 6px; flex-wrap: wrap; }
</style>
