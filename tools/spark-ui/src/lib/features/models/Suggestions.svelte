<script module lang="ts">
	import { drawOrder } from './suggestions';

	// Drawn once each time the app opens, so the cards stay the same between visits to the screen.
	const order = drawOrder();
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '$lib/api/client';
	import type { Hardware } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import VendorMark from '$lib/design-system/components/VendorMark.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { downloadBytes, downloadSpace, driveRead, pickFiles, pickFit, pickSpeed } from '$lib/features/onboarding/picks';
	import { formatBytes, formatNumber } from '$lib/format';
	import type { MessageKey } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { ModelActions } from './actions.svelte';
	import { formatParams, type Fit } from './model-info';
	import ParamTags from './ParamTags.svelte';
	import { suggestionsFor, type Suggestion } from './suggestions';
	import { vendorOfRepo } from './vendors';

	interface Props {
		actions: ModelActions;
		// Shows the repository with all its versions.
		onOpen: (repo: string) => void;
	}

	let { actions, onOpen }: Props = $props();
	const i18n = useI18n();
	const live = useLive();
	const toast = useToast();

	let hardware = $state<Hardware | null>(null);
	let checked = $state(false);
	let starting = $state('');

	// The memory and the drive of this computer, from the manager.
	onMount(() => {
		api.getMachine()
			.then((value) => (hardware = value))
			.catch(() => undefined)
			.finally(() => (checked = true));
	});

	const total = $derived(hardware ? hardware.memory.total_mib * 1024 ** 2 : (live.metrics?.memory?.total_bytes ?? 0));
	const drive = $derived(driveRead(hardware));
	const free = $derived(downloadSpace(hardware, live.downloads?.directory));
	const list = $derived(checked && live.library && total > 0 ? suggestionsFor(order, live.library.models, total, drive) : []);
	const fitText: Record<Fit, MessageKey> = { ok: 'model.fitOk', tight: 'model.fitTight', ssd: 'model.fitSsd', slow: 'model.fitSlow' };
	const fitClass: Record<Fit, string> = { ok: 'fit-ok', tight: 'fit-tight', ssd: 'fit-ssd', slow: 'fit-tight' };
	const fitIcon: Record<Fit, IconName> = { ok: 'check', tight: 'alert', ssd: 'bolt', slow: 'alert' };

	const sizeOf = (item: Suggestion) => downloadBytes(item, undefined, total);
	const downloading = (item: Suggestion) =>
		(live.downloads?.jobs ?? []).some((job) => job.status !== 'completed' && job.status !== 'failed' && job.url.includes(`/${item.repo}/`));

	async function download(item: Suggestion) {
		if (starting) return;
		starting = item.repo;
		try {
			const catalog = await api.getCatalog(item.repo);
			// The full card explains what to do about a model that needs approval, and shows what is there when the file is gone.
			const { model, projector } = pickFiles(item, catalog, total);
			if (!model || catalog.access === 'account' || catalog.access === 'terms') return onOpen(item.repo);
			live.apply('downloads', await api.addDownload(model.url, projector ? [projector.url] : []));
			toast.show(i18n.t('discover.started'));
		} catch (reason) {
			actions.error(reason);
		} finally {
			starting = '';
		}
	}
</script>

{#if list.length > 0}
	<section aria-labelledby="suggested-models" data-suggestions>
		<h2 class="section-title" id="suggested-models">{i18n.t('suggest.title')}</h2>
		<div class="model-list">
			{#each list as item (item.repo)}
				{@const fit = pickFit(item, total)}
				{@const busy = downloading(item)}
				<div class="result" data-suggestion={item.repo}>
					<span class="hex-tile" aria-hidden="true"><VendorMark vendor={vendorOfRepo(item.repo)} /></span>
					<div class="body">
						<div class="mname"><bdi>{item.name}</bdi></div>
						<div class="mtags">
							<ParamTags params={{ moe: Boolean(item.experts), total: formatParams(item.params), active: item.active ? formatParams(item.active) : undefined, ple: item.ple ? formatParams(item.ple) : undefined }} />
							<span class="tag ltr">{formatBytes(i18n.locale, sizeOf(item))}</span>
							{#if item.projector}<span class="tag">{i18n.t('model.capVision')}</span>{/if}
						</div>
						<div class="fits">
							<span class={['fit-label', fitClass[fit]]}><Icon name={fitIcon[fit]} />{i18n.t('model.fitSpeed', { fit: i18n.t(fitText[fit]), speed: formatNumber(i18n.locale, Math.round(pickSpeed(item, total, drive))) })}</span>
							{#if free !== undefined && sizeOf(item) > free}<span class="fit-label fit-tight" data-no-space><Icon name="drive" />{i18n.t('ob.noSpace', { free: formatBytes(i18n.locale, free) })}</span>{/if}
						</div>
					</div>
					<div class="go">
						<Button variant="primary" icon="download" disabled={busy || starting === item.repo} aria-label={i18n.t(busy ? 'suggest.busyFor' : 'suggest.downloadFor', { model: item.name })} onclick={() => void download(item)}>{i18n.t(busy ? 'suggest.busy' : 'discover.download')}</Button>
						<Button variant="ghost" size="sm" aria-label={i18n.t('suggest.versionsFor', { model: item.name })} onclick={() => onOpen(item.repo)}>{i18n.t('suggest.versions')}</Button>
					</div>
				</div>
			{/each}
		</div>
	</section>
{/if}

<style>
	.body { min-width: 0; display: grid; gap: 6px; }
	.fits { display: flex; flex-wrap: wrap; gap: 4px 14px; }
	.go { display: grid; gap: 4px; justify-items: center; }
</style>
