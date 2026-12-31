<script lang="ts">
	import { goto } from '$app/navigation';
	import Help from '$lib/design-system/components/Help.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { expertCells } from '$lib/design-system/hive';
	import { isMoe } from '$lib/features/models/fit';
	import { useLive } from '$lib/state/live.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import { expertCounts, limitOf } from './board';

	// The expert hive: one cell for each expert of the layer that runs now, and what the model waits for in each word.
	interface Props {
		// The model that the hive is about, or empty when none is loaded.
		model: string;
		// The share of the time that goes to waiting for the drive.
		wait: number | null;
	}

	let { model, wait }: Props = $props();
	const i18n = useI18n();
	const explain = useExplain();
	const live = useLive();

	const library = $derived(live.library?.models.find((entry) => entry.id === model));
	const metrics = $derived(live.metrics?.models[model]);
	const experts = $derived(metrics?.paging?.enabled ? (metrics.paging.experts ?? null) : null);
	// Before the first word, the hive has the cells of the model with nothing in them.
	const expected = $derived(library?.metadata?.expert_count ?? 0);
	const count = $derived(experts?.count ?? (expected > 0 ? expected : 127));
	const layout = $derived(expertCells(count));
	const states = $derived(experts?.states ?? '');
	const counts = $derived(expertCounts(states));
	const used = $derived(library?.metadata?.expert_used_count ?? 0);
	// A dense model has no experts: one sentence says so, in place of the hive (8.3.14).
	const dense = $derived(library !== undefined && !isMoe(library));
	const limit = $derived(limitOf(wait));
	const waitPercent = $derived(Math.round((wait ?? 0) * 100));
	const limitKey = { drive: 'activity.limitDrive', both: 'activity.limitBoth', compute: 'activity.limitCompute', none: 'activity.limitNone' } as const;
	const why = $derived(explain(limitKey[limit], { percent: waitPercent }));
</script>

<div class="card hive-card" data-card="hive">
	<h3>{i18n.t('activity.hive')}{#if experts && !dense}<Help name={i18n.t('activity.hive')} text={used > 0 ? i18n.t('activity.hiveText', { count, used }) : i18n.t('activity.hiveTextAny', { count })} />{/if}{#if experts}<span class="badge">{i18n.t(metrics?.generating ? 'activity.layerNow' : 'activity.layerLast', { layer: experts.layer + 1 })}</span>{/if}</h3>
	{#if dense}
		<p class="text">{i18n.t('activity.hiveDense')}</p>
		{#if model}<LinkButton class="to-model" iconEnd="next" onclick={() => void goto(`#/models/${encodeURIComponent(model)}`)}>{i18n.t('activity.toModel')}</LinkButton>{/if}
	{:else}
	<div class="experts">
		<svg class="hive" viewBox={layout.viewBox} width="300" height="264" aria-hidden="true" focusable="false">
			{#each layout.cells as cell, index (index)}<polygon class={['cell', states[index] === '1' && 'on', states[index] === '2' && 'read']} points={cell.points} />{/each}
		</svg>
		<div>
			{#if experts}
				<p class="sr-only">{i18n.t('activity.hiveCounts', counts)}</p>
			{:else}
				<p class="text">{i18n.t(model && !metrics?.paging?.enabled ? 'activity.hiveNone' : 'activity.hiveWaiting')}</p>
			{/if}
			<div class="legend-row"><span><span class="sw hv-on"></span>{i18n.t('activity.inMemory')}</span><span><span class="sw hv-read"></span>{i18n.t('activity.reading')}</span><span><span class="sw hv-off"></span>{i18n.t('activity.onDrive')}</span></div>
			<div class="why" data-limit={limit}>
				<b>{i18n.t('activity.limit')}</b>{' '}{why.short ?? why.help}{#if why.short && why.help}{' '}<Help name={i18n.t('activity.limit')} text={why.help} />{/if}
				{#if wait !== null}
					<div class="split" role="img" aria-label={i18n.t('activity.splitLabel', { wait: waitPercent, compute: 100 - waitPercent })}>
						{#if waitPercent > 0}<span class="t-wait" style:flex={waitPercent}>{waitPercent >= 12 ? `${waitPercent}%` : ''}</span>{/if}
						{#if waitPercent < 100}<span class="t-comp" style:flex={100 - waitPercent}>{waitPercent <= 88 ? `${100 - waitPercent}%` : ''}</span>{/if}
					</div>
					<div class="legend-row"><span><span class="sw t-wait"></span>{i18n.t('activity.waiting')}</span><span><span class="sw t-comp"></span>{i18n.t('activity.computing')}</span></div>
				{/if}
			</div>
			{#if model}<LinkButton class="to-model" iconEnd="next" onclick={() => void goto(`#/models/${encodeURIComponent(model)}`)}>{i18n.t('activity.toModel')}</LinkButton>{/if}
		</div>
	</div>
	{/if}
</div>

<style>
	.hive-card { margin-top: 12px; }
	.badge { font-size: 12px; font-weight: 600; padding: 1px 8px; border-radius: 999px; --corner: round; background: var(--surface-2); color: var(--text-2); }
	.experts { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 20px; align-items: center; }
	.hive { width: 300px; height: 264px; display: block; max-width: 100%; }
	.cell { fill: var(--hive-off); stroke: var(--hive-stroke); stroke-width: 1; transition: fill .5s var(--ease), filter .5s var(--ease); }
	.cell.on { fill: url(#spark-grad); stroke: transparent; filter: drop-shadow(0 0 3px rgba(56, 189, 248, .55)); }
	.cell.read { fill: var(--brand); stroke: transparent; filter: drop-shadow(0 0 4px rgba(139, 92, 246, .6)); }
	.text { margin: 0 0 10px; line-height: 1.75; }
	.why { margin-top: 14px; padding: 12px; border-radius: var(--r-s); background: var(--inner); border: 1px solid transparent; font-size: 13px; line-height: 1.7; }
	.experts :global(.to-model) { margin-top: 12px; }
	.hv-on { background: linear-gradient(135deg, var(--spark-a), var(--spark-b)); }
	.hv-read { background: var(--brand); }
	.hv-off { background: var(--hive-off); border: 1px solid var(--hive-stroke); }
	@media (max-width: 1180px) { .experts { grid-template-columns: minmax(0, 1fr); } }
</style>
