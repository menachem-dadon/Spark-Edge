<script lang="ts">
	import { api } from '$lib/api/client';
	import type { Hardware, RequestRow } from '$lib/api/types';
	import Fill from '$lib/design-system/components/Fill.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import { formatBytes, formatGigabytes, formatNumber } from '$lib/format';
	import { isMoe } from '$lib/features/models/fit';
	import { isLoaded, runtimeStatus } from '$lib/features/models/model-info';
	import { driveSpeed } from '$lib/features/settings/hardware';
	import { day } from '$lib/time';
	import { useLive } from '$lib/state/live.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import { cacheSavings, combined, focusOf, lastKnown, share, shares, writeSpeed } from './board';
	import Counters from './Counters.svelte';
	import ExpertHive from './ExpertHive.svelte';
	import LineChart from './LineChart.svelte';
	import Metric from './Metric.svelte';

	// The engine board: the speeds, the experts, the drive and the memory, now and over the last five minutes.
	interface Props {
		requests: readonly RequestRow[];
	}

	let { requests }: Props = $props();
	const i18n = useI18n();
	const explain = useExplain();
	const live = useLive();
	const MB = 1024 ** 2;
	// Twelve points are one minute.
	const MINUTE = 12;

	let chosen = $state('');
	// The measured read speed of the model drive (Settings > Engine and hardware), to compare with what the model reads now.
	let hardware = $state<Hardware | null>(null);
	$effect(() => {
		api.getMachine().then(
			(value) => (hardware = value),
			() => (hardware = null)
		);
	});

	const nameOf = (id: string) => live.library?.models.find((model) => model.id === id)?.display_name ?? id;
	const helper = $derived(live.status?.config?.background_model ?? '');
	const loaded = $derived(live.models.filter((model) => isLoaded(runtimeStatus(live.models, model.id))).map((model) => model.id));
	const options = $derived([{ value: '', label: i18n.t('activity.allModels') }, ...loaded.map((id) => ({ value: id, label: id === helper ? i18n.t('activity.modelHelper', { model: nameOf(id) }) : nameOf(id) }))]);
	// A model that was unloaded leaves the list, and the board shows all of them again.
	const selected = $derived(loaded.includes(chosen) ? chosen : '');
	const ids = $derived(selected ? [selected] : loaded);
	const focus = $derived(focusOf(ids, live.metrics, live.activity, live.models.find((model) => model.sparkmoe?.last_loaded)?.id));
	const series = $derived(combined(live.activity, ids));

	const write = $derived(writeSpeed(ids, live.metrics, focus));
	const read = $derived(live.metrics?.models[focus]?.prompt_tokens_per_second || null);
	const streams = $derived(ids.some((id) => live.metrics?.models[id]?.paging?.enabled));
	// Every model on the board is dense (not a mixture of experts): the experts do not apply to it (8.3.14).
	const dense = $derived(
		ids.length > 0 &&
			ids.every((id) => {
				const entry = live.library?.models.find((model) => model.id === id);
				return entry !== undefined && !isMoe(entry);
			})
	);
	const hits = $derived(series ? share(series.hits, series.lookups, MINUTE) : null);
	const drive = $derived(ids.reduce((total, id) => total + (live.metrics?.models[id]?.drive_bytes_per_second ?? 0), 0));
	const measured = $derived(hardware?.drive.speed ?? null);
	const driveText = $derived(
		measured
			? i18n.t('activity.driveVsMeasured', {
					share: formatNumber(i18n.locale, Math.min(100, (drive / measured.bytes_per_second) * 100), 0),
					speed: driveSpeed(i18n.locale, measured.bytes_per_second),
					when: day(i18n.locale, i18n.t, measured.measured_ms)
				})
			: i18n.t('activity.driveText')
	);
	const memory = $derived(live.metrics?.memory);
	const used = $derived(memory ? memory.total_bytes - memory.available_bytes : 0);
	const usedPercent = $derived(memory && memory.total_bytes > 0 ? Math.round((used / memory.total_bytes) * 100) : 0);
	const ours = $derived(loaded.reduce((total, id) => total + (live.metrics?.models[id]?.paging?.process_rss_bytes ?? 0), 0));
	const aboutMemory = $derived(explain('activity.memoryText', { size: formatBytes(i18n.locale, ours) }));
	const savings = $derived(cacheSavings(requests, selected ? [selected] : null, MINUTE));
	const saved = $derived(savings.at(-1));
	const emptySeries = $derived(Array.from({ length: live.activity?.points ?? 60 }, () => null));
	const wait = $derived(series ? share(series.wait_ms, series.busy_ms, MINUTE) : null);
	const percent = (value: number) => formatNumber(i18n.locale, value * 100, 0);
	const writing = $derived(Object.values(live.metrics?.models ?? {}).some((model) => model.generating));
</script>

<div class="toolbar model">
	<label class="muted" for="activity-model">{i18n.t('activity.dataOf')}</label>
	<Select id="activity-model" class="pick" {options} bind:value={() => selected, (value) => (chosen = value)} />
</div>
{#if loaded.length === 0}<p class="muted nothing" role="status">{i18n.t('activity.nothing')}</p>{/if}

<div class="metrics">
	<Metric still={writing} id="write" icon="bolt" label={i18n.t('activity.writeSpeed')} value={write === null ? null : formatNumber(i18n.locale, write)} unit={i18n.t('activity.tokensPerSecond')} help={i18n.t('activity.writeSpeedText')} spark={lastKnown(series?.write ?? [], MINUTE)} />
	<Metric still={writing} id="read" icon="file" label={i18n.t('activity.readSpeed')} value={read === null ? null : formatNumber(i18n.locale, read, read >= 100 ? 0 : 1)} unit={i18n.t('activity.tokensPerSecond')} help={i18n.t('activity.readSpeedText')} spark={lastKnown(series?.read ?? [], MINUTE)} />
	{#if dense}
		<Metric still={writing} id="hits" icon="layers" label={i18n.t('activity.hits')} value={null} unit="%" tight text={i18n.t('activity.hitsDense')} spark={[]} />
	{:else if loaded.length > 0 && !streams}
		<Metric still={writing} id="hits" icon="layers" label={i18n.t('activity.hits')} value={percent(1)} unit="%" tight text={i18n.t('activity.hitsNone')} spark={[]} />
	{:else}
		<Metric still={writing} id="hits" icon="layers" label={i18n.t('activity.hits')} value={hits === null ? null : percent(hits)} unit="%" tight help={i18n.t('activity.hitsText')} spark={series ? lastKnown(shares(series.hits, series.lookups), MINUTE) : []} />
	{/if}
	<Metric still={writing} id="drive" icon="drive" label={i18n.t('activity.drive')} value={loaded.length > 0 ? formatNumber(i18n.locale, drive / MB, 0) : null} unit="MB/s" help={driveText} spark={lastKnown(series?.drive ?? [], MINUTE)} />
	<Metric
		still={writing}
		id="memory"
		icon="cpu"
		label={i18n.t('activity.memory')}
		value={memory ? formatGigabytes(i18n.locale, used) : null}
		unit={memory ? i18n.t('activity.memoryOf', { total: formatGigabytes(i18n.locale, memory.total_bytes) }) : ''}
		text={ours > 0 ? aboutMemory.short : i18n.t('activity.memoryPlain')}
		help={ours > 0 ? aboutMemory.help : undefined}
	>
		{#if memory}<div class={['meter', usedPercent >= 70 && 'warn']} role="img" aria-label={i18n.t('activity.memoryLabel', { percent: usedPercent })}><Fill value={used / memory.total_bytes} /></div>{/if}
	</Metric>
	<Metric still={writing} id="saved" icon="db" label={i18n.t('activity.saved')} value={saved === undefined ? null : percent(saved)} unit="%" tight help={i18n.t('activity.savedText')} spark={savings} />
</div>

<div class="charts">
	<LineChart id="chart-write" title={i18n.t('activity.chartWrite')} {...explain('activity.chartWriteSub')} unit={i18n.t('activity.tokensPerSecond')} values={series?.write ?? emptySeries} stepMs={live.activity?.step_ms ?? 5000} none={i18n.t('activity.notWriting')} />
	<LineChart id="chart-drive" title={i18n.t('activity.chartDrive')} {...explain('activity.chartDriveSub')} unit="MB/s" values={(series?.drive ?? emptySeries).map((value) => (value === null ? null : value / MB))} stepMs={live.activity?.step_ms ?? 5000} none={i18n.t('activity.notMeasured')} />
</div>

<ExpertHive model={focus} {wait} />

<LevelGate min="developer">{#if focus}{#key focus}<Counters model={focus} name={nameOf(focus)} />{/key}{/if}</LevelGate>

<style>
	.model { margin-bottom: 0; }
	.model label { font-size: 13px; }
	.model :global(.pick) { font-size: 13px; }
	.model :global(.pick .field) { height: var(--h-m); min-width: 240px; }
	.nothing { margin: 12px 2px 0; font-size: 13px; }
	.metrics { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1px; margin-top: 16px; overflow: hidden; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--line-soft); }
	.charts { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: start; margin-top: 12px; }
	@media (max-width: 1180px) {
		.metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
		.charts { grid-template-columns: minmax(0, 1fr); }
	}
</style>
