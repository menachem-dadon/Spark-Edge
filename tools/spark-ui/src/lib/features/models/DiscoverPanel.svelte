<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { api, ApiError } from '$lib/api/client';
	import type { Catalog, CatalogFile, CatalogPart, DownloadSettings, SearchModel } from '$lib/api/types';
	import { describeError, errorText } from '$lib/api/errors';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { formatBytes } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { ModelActions } from './actions.svelte';
	import { readDiscoverInput } from './discover-input';
	import { formatParams, recommendedFile, sizeFit, type Fit } from './model-info';
	import Suggestions from './Suggestions.svelte';
	import { vendorOfRepo } from './vendors';
	import VendorMark from '$lib/design-system/components/VendorMark.svelte';
	import { tip } from '$lib/design-system/tip';
	import { contextLabel } from './profile';

	interface Props {
		actions: ModelActions;
		// What the box holds when the screen opens.
		find?: string;
	}

	let { actions, find = '' }: Props = $props();
	const i18n = useI18n();
	const live = useLive();
	const toast = useToast();
	const uid = $props.id();

	type Details = { state: 'loading' } | { state: 'ready'; catalog: Catalog } | { state: 'failed'; error: string };

	let settings = $state<DownloadSettings | null>(null);
	// One box (wave UI-8.4): words to search, a repository (owner/name or its link), or a link to a GGUF file.
	let query = $state(untrack(() => find));
	let results = $state<SearchModel[] | null>(null);
	let searching = $state(false);
	let details = $state<Record<string, Details>>({});
	let chosen = $state<Record<string, string>>({});
	// The parts that download next to the model, per repository: the vision part is on by default, MTP is off.
	let withVision = $state<Record<string, boolean>>({});
	let projector = $state<Record<string, string>>({});
	let withMtp = $state<Record<string, boolean>>({});
	let mtpChoice = $state<Record<string, string>>({});
	let searchError = $state('');
	let sequence = 0;

	const memory = $derived(live.metrics?.memory.total_bytes ?? 0);
	const off = $derived(settings?.huggingface === false);
	const input = $derived(readDiscoverInput(query));
	const fitText: Record<Fit, 'model.fitOk' | 'model.fitTight' | 'model.fitSsd' | 'model.fitSlow'> = { ok: 'model.fitOk', tight: 'model.fitTight', ssd: 'model.fitSsd', slow: 'model.fitSlow' };
	const fitClass: Record<Fit, string> = { ok: 'fit-ok', tight: 'fit-tight', ssd: 'fit-ssd', slow: 'fit-tight' };
	const fitOrder: Fit[] = ['ok', 'tight', 'ssd', 'slow'];
	const compact = new Intl.NumberFormat('en-US', { notation: 'compact' });

	$effect(() => {
		api.getDownloadSettings().then(
			(value) => (settings = value),
			() => (settings = null)
		);
	});

	// Searches a moment after the typing stops, and shows only the answer of the last search. A repository opens its
	// card at once; when Hugging Face does not know it, the text is searched instead.
	$effect(() => {
		const value = input;
		if (off || value.kind === 'empty' || value.kind === 'file' || (value.kind === 'search' && value.text.length < 2)) {
			++sequence;
			results = null;
			searching = false;
			searchError = '';
			return;
		}
		const id = ++sequence;
		searching = true;
		const timer = setTimeout(async () => {
			try {
				if (value.kind === 'repo') {
					const catalog = await openRepo(value.repo);
					if (id !== sequence) return;
					if (catalog) {
						searchError = '';
						results = [{ id: catalog.repo, downloads: catalog.downloads, likes: catalog.likes, pipeline_tag: catalog.pipeline_tag, tags: [] }];
						return;
					}
				}
				const found = (await api.searchModels(value.kind === 'repo' ? value.repo : value.text)).models;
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

	function ready(repo: string, catalog: Catalog) {
		details[repo] = { state: 'ready', catalog };
		const best = recommendedFile(catalog.files, catalog.moe, memory);
		if (best && !chosen[repo]) chosen[repo] = best.name;
		if (withVision[repo] === undefined) withVision[repo] = true;
		const preferred = catalog.projectors.find((item) => /f16/i.test(item.name)) ?? catalog.projectors[0];
		if (preferred && !projector[repo]) projector[repo] = preferred.url;
		if (catalog.mtp_files?.[0] && !mtpChoice[repo]) mtpChoice[repo] = catalog.mtp_files[0].url;
	}

	// The card of one repository, or undefined when Hugging Face does not know it.
	async function openRepo(repo: string): Promise<Catalog | undefined> {
		try {
			const catalog = await api.getCatalog(repo);
			ready(catalog.repo, catalog);
			return catalog;
		} catch (reason) {
			if (reason instanceof ApiError && (reason.status === 400 || reason.status === 404)) return undefined;
			throw reason;
		}
	}

	// The file lists come one by one, so the first results fill in first.
	async function loadDetails(models: SearchModel[]) {
		for (const model of models) {
			if (details[model.id]) continue;
			details[model.id] = { state: 'loading' };
			try {
				ready(model.id, await api.getCatalog(model.id));
			} catch (reason) {
				details[model.id] = { state: 'failed', error: errorText(describeError(reason, i18n.locale)) };
			}
		}
	}

	function selected(repo: string, catalog: Catalog): CatalogFile | undefined {
		return catalog.files.find((file) => file.name === chosen[repo]) ?? catalog.files[0];
	}

	// The vision part and the MTP part go with the model, when they are on.
	function extras(repo: string, catalog: Catalog): string[] {
		const list: string[] = [];
		if (catalog.projectors.length > 0 && withVision[repo] !== false && projector[repo]) list.push(projector[repo]);
		if ((catalog.mtp_files?.length ?? 0) > 0 && withMtp[repo] && mtpChoice[repo]) list.push(mtpChoice[repo]);
		return list;
	}

	function totalBytes(repo: string, catalog: Catalog): number {
		const parts: CatalogPart[] = [...catalog.projectors, ...(catalog.mtp_files ?? [])];
		const extra = extras(repo, catalog).reduce((sum, url) => sum + (parts.find((part) => part.url === url)?.size_bytes ?? 0), 0);
		return (selected(repo, catalog)?.size_bytes ?? 0) + extra;
	}

	async function download(url: string, extra: string[] = []) {
		try {
			live.apply('downloads', await api.addDownload(url, extra));
			toast.say(i18n.t('discover.started'));
			return true;
		} catch (reason) {
			actions.error(reason);
			return false;
		}
	}

	async function downloadLink() {
		if (input.kind === 'file' && (await download(input.url))) query = '';
	}

	function quantOptions(catalog: Catalog) {
		const best = recommendedFile(catalog.files, catalog.moe, memory);
		return catalog.files.map((file) => {
			const fit = sizeFit(file.size_bytes, catalog.moe, memory);
			const parts = [file.quant || file.name, formatBytes(i18n.locale, file.size_bytes)];
			if (file.parts > 1) parts.push(i18n.t('discover.parts', { count: file.parts }));
			parts.push(i18n.t(fitText[fit]));
			if (best?.name === file.name) parts.push(i18n.t('discover.recommended'));
			return { value: file.name, label: parts.join(' \u00b7 ') };
		});
	}

	// How many quantizations fit each way, in the order from best to worst.
	function fitSummary(catalog: Catalog): { fit: Fit; count: number }[] {
		const counts = new Map<Fit, number>();
		for (const file of catalog.files) {
			const fit = sizeFit(file.size_bytes, catalog.moe, memory);
			counts.set(fit, (counts.get(fit) ?? 0) + 1);
		}
		return fitOrder.filter((fit) => counts.has(fit)).map((fit) => ({ fit, count: counts.get(fit)! }));
	}

	function partOptions(parts: readonly CatalogPart[]) {
		return parts.map((part) => ({ value: part.url, label: `${part.quant || part.name} \u00b7 ${formatBytes(i18n.locale, part.size_bytes)}` }));
	}

	function tags(catalog: Catalog): string[] {
		const list: string[] = [];
		if (catalog.params) {
			const total = formatParams(catalog.params);
			list.push(i18n.t(catalog.moe ? 'model.moe' : 'model.dense', { total }));
			if (catalog.moe && catalog.active_params) list.push(i18n.t('model.moeActive', { active: formatParams(catalog.active_params) }));
		}
		if (catalog.context_length) list.push(i18n.t('model.ctxTag', { ctx: contextLabel(catalog.context_length) }));
		return list;
	}

	// The same icons as in the library.
	function caps(catalog: Catalog): { icon: 'eye' | 'tool' | 'brain' | 'mic' | 'bolt'; label: string }[] {
		const list: { icon: 'eye' | 'tool' | 'brain' | 'mic' | 'bolt'; label: string }[] = [];
		if (catalog.supports_vision) list.push({ icon: 'eye', label: i18n.t('model.capVision') });
		if (catalog.supports_audio) list.push({ icon: 'mic', label: i18n.t('model.capAudio') });
		if (catalog.supports_tools) list.push({ icon: 'tool', label: i18n.t('model.capTools') });
		if (catalog.supports_reasoning) list.push({ icon: 'brain', label: i18n.t('model.capReasoning') });
		if ((catalog.mtp_files?.length ?? 0) > 0) list.push({ icon: 'bolt', label: i18n.t('model.capMtp') });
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
<div class="fld box">
	<div class="input-row">
		<TextField
			search
			placeholder={i18n.t('discover.search')}
			aria-label={i18n.t('discover.search')}
			aria-describedby="{uid}-hint"
			disabled={off}
			bind:value={query}
			onkeydown={(event) => event.key === 'Enter' && input.kind === 'file' && void downloadLink()}
		/>
	</div>
	<div class="hint" id="{uid}-hint">{i18n.t('discover.searchHint')} {i18n.t('discover.note', { memory: formatBytes(i18n.locale, memory) })}</div>
</div>

{#if input.kind === 'file' && !off}
	<div class="result link-card" data-link>
		<span class="cap-tile" aria-hidden="true"><Icon name="file" /></span>
		<div>
			<div class="mname"><bdi>{input.name}</bdi></div>
			<div class="muted small">{i18n.t('discover.linkFile')}</div>
		</div>
		<Button variant="primary" icon="download" onclick={() => void downloadLink()}>{i18n.t('discover.download')}</Button>
	</div>
{/if}

<div aria-live="polite">
	{#if searchError}
		<p class="callout err"><Icon name="alert" /><span>{searchError}</span></p>
	{:else if searching && !results}
		<p class="muted">{i18n.t('discover.searching')}</p>
	{:else if results && results.length === 0}
		<p class="muted">{i18n.t('discover.empty')}</p>
	{:else if !results && !off && input.kind !== 'file'}
		<p class="muted">{i18n.t('discover.start')}</p>
	{/if}
</div>

<!-- Nothing goes to Hugging Face for these cards, and they are not offered when it is off. -->
{#if settings && !off && input.kind === 'empty'}<Suggestions {actions} onOpen={(repo) => (query = repo)} />{/if}

{#if results && results.length > 0 && input.kind !== 'file'}
	<div class="model-list">
		{#each results as model (model.id)}
			{@const info = details[model.id]}
			<div class="result" data-repo={model.id}>
				<span class="hex-tile" aria-hidden="true"><VendorMark vendor={vendorOfRepo(model.id)} /></span>
				<div class="body">
					<div class="mname"><bdi>{model.id}</bdi></div>
					<div class="mtags">
						{#if info?.state === 'ready'}{#each tags(info.catalog) as tag, index (index)}<span class="tag">{tag}</span>{/each}{/if}
						<span class="tag ltr">{i18n.t('discover.downloads', { count: compact.format(model.downloads) })}</span>
						{#if info?.state === 'ready' && info.catalog.gated}<span class="tag gated" {...tip(i18n.t('discover.gatedHint'))}><Icon name="lock" />{i18n.t('discover.gated')}</span>{/if}
						{#if info?.state === 'ready'}
							{#each caps(info.catalog) as cap (cap.icon)}<span class="cap" data-tip={cap.label}><Icon name={cap.icon} /><span class="sr-only">{cap.label}</span></span>{/each}
						{/if}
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
						{@const catalog = info.catalog}
						{@const file = selected(model.id, catalog)}
						<div class="pick">
							<label class="pick-field">
								<span class="lbl">{i18n.t('discover.quant')}</span>
								<Select options={quantOptions(catalog)} value={file?.name ?? ''} onchange={(value) => (chosen[model.id] = value)} />
							</label>
							<div class="fit-sum" aria-label={i18n.t('discover.fitSummary')}>
								{#each fitSummary(catalog) as item (item.fit)}<span class={['fit-label', fitClass[item.fit]]}>{i18n.t('discover.fitCount', { fit: i18n.t(fitText[item.fit]), count: item.count })}</span>{/each}
							</div>
						</div>
						{#if catalog.projectors.length > 0}
							<div class="part">
								<Switch checked={withVision[model.id] !== false} aria-label={i18n.t('discover.vision')} onchange={(event) => (withVision[model.id] = event.currentTarget.checked)} />
								<span class="part-text"><span class="part-name">{i18n.t('discover.vision')}</span><span class="muted">{i18n.t('discover.visionHint')}</span></span>
								{#if withVision[model.id] !== false && catalog.projectors.length > 1}
									<Select options={partOptions(catalog.projectors)} value={projector[model.id] ?? catalog.projectors[0]!.url} aria-label={i18n.t('discover.visionQuant')} onchange={(value) => (projector[model.id] = value)} />
								{/if}
							</div>
						{/if}
						{#if (catalog.mtp_files?.length ?? 0) > 0}
							<div class="part">
								<Switch checked={Boolean(withMtp[model.id])} aria-label={i18n.t('discover.mtp')} onchange={(event) => (withMtp[model.id] = event.currentTarget.checked)} />
								<span class="part-text"><span class="part-name">{i18n.t('discover.mtp')}</span><span class="muted">{i18n.t('discover.mtpHint')}</span></span>
								{#if withMtp[model.id] && (catalog.mtp_files?.length ?? 0) > 1}
									<Select options={partOptions(catalog.mtp_files ?? [])} value={mtpChoice[model.id] ?? ''} aria-label={i18n.t('discover.mtpFile')} onchange={(value) => (mtpChoice[model.id] = value)} />
								{/if}
							</div>
						{/if}
					{/if}
				</div>
				{#if info?.state === 'ready' && info.catalog.files.length > 0}
					{@const catalog = info.catalog}
					{@const file = selected(model.id, catalog)}
					<div class="go">
						<Button variant="primary" icon="download" disabled={!file || catalog.access === 'account' || catalog.access === 'terms'} onclick={() => file && void download(file.url, extras(model.id, catalog))}>{i18n.t('discover.download')}</Button>
						<span class="muted small total">{i18n.t('discover.total', { size: formatBytes(i18n.locale, totalBytes(model.id, catalog)) })}</span>
					</div>
				{:else}
					<span></span>
				{/if}
			</div>
		{/each}
	</div>
{/if}

<style>
	.box { margin: 16px 0 14px; max-width: 760px; }
	.box :global(.search) { width: 100%; }
	.fld { display: grid; gap: 6px; }
	.lbl { font-size: 13px; font-weight: 600; }
	.hint { font-size: 12px; color: var(--text-2); line-height: 1.55; }
	.small { font-size: 13px; margin-top: 8px; }
	.off { margin-top: 16px; align-items: center; }
	.gated { display: inline-flex; align-items: center; gap: 4px; color: var(--warning); }
	.gated :global(svg.i) { width: 13px; height: 13px; }
	.access { margin-top: 8px; align-items: center; flex-wrap: wrap; }
	.access-actions { display: flex; gap: 6px; flex-wrap: wrap; }
	.body { min-width: 0; display: grid; gap: 8px; align-content: start; }
	/* A card keeps a limited height: one menu of quantizations instead of a button per file. */
	.result { max-height: 360px; overflow: auto; }
	.pick { display: flex; flex-wrap: wrap; align-items: end; gap: 8px 14px; }
	.pick-field { display: grid; gap: 4px; }
	.fit-sum { display: flex; flex-wrap: wrap; gap: 6px 12px; padding-bottom: 8px; }
	.part { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
	.part-text { display: grid; font-size: 13px; line-height: 1.45; min-width: 200px; flex: 1; }
	.part-name { font-weight: 600; font-size: 13px; }
	.cap { width: 24px; height: 24px; border-radius: var(--r-s); display: inline-grid; place-items: center; background: var(--inner); color: var(--text-2); border: 1px solid transparent; }
	.cap :global(svg.i) { width: 14px; height: 14px; }
	.cap-tile { width: 44px; height: 44px; border-radius: var(--r-s); display: grid; place-items: center; background: var(--inner); color: var(--text-2); }
	.go { display: grid; gap: 4px; justify-items: end; align-content: start; }
	.total { margin: 0; }
	.link-card { margin-bottom: 14px; }
</style>
