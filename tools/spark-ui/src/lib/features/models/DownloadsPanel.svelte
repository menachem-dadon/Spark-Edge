<script lang="ts">
	import { goto } from '$app/navigation';
	import { api } from '$lib/api/client';
	import type { DownloadJob } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Fill from '$lib/design-system/components/Fill.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { formatBytes, formatRate } from '$lib/format';
	import { localeInfo, translateParts } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { ModelActions } from './actions.svelte';
	import { forChat, partKind, quantOf } from './model-info';
	import { vendorOf } from './vendors';
	import VendorMark from '$lib/design-system/components/VendorMark.svelte';
	import { downloadName, modelPageOf, timeLeft } from './downloads';

	interface Props {
		actions: ModelActions;
	}

	// The owner of the repository in a Hugging Face link: https://huggingface.co/owner/name/resolve/...
	const repoOwnerOf = (url: string) => /huggingface\.co\/([^/]+)\//.exec(url)?.[1] ?? '';

	let { actions }: Props = $props();
	const i18n = useI18n();
	const live = useLive();
	const toast = useToast();

	// Newest first, as the user looks for what was just started.
	const jobs = $derived([...(live.downloads?.jobs ?? [])].sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0)));

	async function act(run: () => Promise<{ jobs: DownloadJob[]; directory: string }>, message = '') {
		try {
			live.apply('downloads', await run());
			if (message) toast.show(message);
		} catch (reason) {
			actions.error(reason);
		}
	}

	function percent(job: DownloadJob): number {
		const done = job.status === 'verifying' ? (job.verified_bytes ?? 0) : job.downloaded_bytes;
		return job.total_bytes > 0 ? Math.min(100, (done / job.total_bytes) * 100) : 0;
	}

	function left(job: DownloadJob): string | undefined {
		const time = timeLeft(job);
		if (!time) return undefined;
		const key = time.unit === 'hours' ? 'downloads.hours' : time.unit === 'minutes' ? 'downloads.minutes' : 'downloads.seconds';
		return i18n.t('downloads.left', { time: i18n.t(key, { count: time.count }) });
	}

	function finishedAt(job: DownloadJob): string {
		if (!job.completed_at) return '';
		const date = new Date(job.completed_at * 1000);
		const tag = localeInfo[i18n.locale].tag;
		const time = new Intl.DateTimeFormat(tag, { hour: '2-digit', minute: '2-digit' }).format(date);
		if (date.toDateString() === new Date().toDateString()) return i18n.t('downloads.today', { time });
		return new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date);
	}

	function done(job: DownloadJob): string {
		if (job.verify === 'passed') return i18n.t('downloads.donePassed');
		if (job.verify === 'unavailable') return i18n.t('downloads.doneUnavailable');
		return i18n.t('downloads.doneSkipped');
	}

	// A part that joins a model has the name of a file that says nothing, so the row says what it is for.
	function nameOf(job: DownloadJob): string {
		if (!job.part_of) return downloadName(job.filename);
		const model = live.library?.models.find((item) => item.path === job.part_of);
		return i18n.t(`downloads.part.${partKind(job.adds)}`, { model: model?.display_name ?? downloadName(job.part_of) });
	}

	function libraryModel(job: DownloadJob) {
		return (live.library?.models ?? []).find((model) => model.path === job.path || (model.files ?? []).includes(job.path));
	}
</script>

{#if jobs.length === 0}
	<p class="muted first">{i18n.t('downloads.empty')}</p>
{:else}
	<div class="model-list first">
		{#each jobs as job (job.id)}
			{@const name = nameOf(job)}
			{@const quant = job.quant || quantOf(job.filename)}
			<div class="dl-row" data-job={job.id} data-status={job.status}>
				<span class="hex-tile" aria-hidden="true"><VendorMark vendor={vendorOf({ display_name: name, path: job.filename, metadata: undefined, org: repoOwnerOf(job.url) })} /></span>
				<div>
					<div class="mname"><bdi>{name}</bdi>{#if quant}<span class="tag ltr quant">{quant}</span>{/if}</div>
					{#if job.status === 'completed'}
						{@const verifiedOk = job.verify === 'passed'}
						<div class="prog-meta done"><span class={['fit-label', verifiedOk ? 'fit-ok' : 'fit-ssd']}><Icon name={verifiedOk ? 'check' : 'info'} />{done(job)}</span><span>{finishedAt(job)}</span></div>
					{:else if job.status === 'failed' && (job.error_code === 'access-account' || job.error_code === 'access-terms')}
						{@const page = modelPageOf(job.url)}
						<div class="prog-meta done access" data-access={job.error_code}><span class="fit-label fit-tight"><Icon name="lock" />{i18n.t(job.error_code === 'access-account' ? 'access.account' : 'access.terms')}</span></div>
						<div class="access-actions">
							{#if page}<Button size="sm" href={page}>{i18n.t('access.page')}</Button>{/if}
							{#if job.error_code === 'access-account'}<Button size="sm" onclick={() => void goto('#/settings/storage')}>{i18n.t('access.connect')}</Button>{/if}
						</div>
					{:else if job.status === 'failed'}
						<div class="prog-meta done"><span class="fit-label fit-tight"><Icon name="alert" />{job.verify === 'failed' ? i18n.t('downloads.verifyFailed') : i18n.t('downloads.failed', { error: job.error })}</span></div>
					{:else}
						<div class="progress" role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent(job))}><Fill value={percent(job) / 100} /></div>
						<div class="prog-meta">
							{#if job.status === 'verifying'}
								<span>{i18n.t('downloads.verifying', { percent: Math.round(percent(job)) })}</span>
							{:else if job.status === 'queued'}
								<span>{i18n.t('downloads.queued')}</span>
							{:else if job.status === 'paused'}
								<span>{i18n.t('downloads.paused')}</span>
							{:else}
								<span
									>{#each translateParts(i18n.locale, 'downloads.progress', { done: formatBytes(i18n.locale, job.downloaded_bytes), total: formatBytes(i18n.locale, job.total_bytes) }) as part, index (index)}{#if part.param}<bdi>{part.text}</bdi>{:else}{part.text}{/if}{/each}{#if job.bytes_per_second}{' · '}<bdi>{formatRate(i18n.locale, job.bytes_per_second)}</bdi>{/if}</span
								>
								{#if left(job)}<span>{left(job)}</span>{/if}
							{/if}
						</div>
					{/if}
				</div>
				<div class="mrow-actions">
					{#if job.status === 'completed'}
						{@const model = libraryModel(job)}
						{#if model && forChat(model)}<Button size="sm" icon="chat" onclick={() => actions.chat(model)}>{i18n.t('model.chat')}</Button>{:else if model && !model.draft_only}<Button size="sm" onclick={() => void goto(`#/models/${encodeURIComponent(model.id)}`)}>{i18n.t('open.page')}</Button>{/if}
						<IconButton size="sm" icon="x" label={i18n.t('downloads.removeFor', { name })} onclick={() => void act(() => api.removeDownload(job.id), i18n.t('downloads.removed'))} />
					{:else}
						{#if job.status === 'paused' || job.status === 'failed'}
							<Button size="sm" icon={job.status === 'failed' ? 'refresh' : 'play'} onclick={() => void act(() => api.resumeDownload(job.id))}>{job.status === 'failed' ? i18n.t('downloads.retry') : i18n.t('downloads.resume')}</Button>
						{:else if job.status !== 'verifying'}
							<Button size="sm" icon="pause" onclick={() => void act(() => api.pauseDownload(job.id))}>{i18n.t('downloads.pause')}</Button>
						{/if}
						<IconButton size="sm" icon="x" label={i18n.t('downloads.cancelFor', { name })} onclick={() => void act(() => api.removeDownload(job.id), i18n.t('downloads.cancelled'))} />
					{/if}
				</div>
			</div>
		{/each}
	</div>
{/if}

<style>
	.first { margin-top: 16px; }
	.quant { font-weight: 400; font-size: 12px; }
	.done { margin-top: 6px; }
	.access-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
	.done .fit-label { font-weight: 600; }
</style>
