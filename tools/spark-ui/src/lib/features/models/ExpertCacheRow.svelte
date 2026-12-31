<script lang="ts">
	import type { ModelProfile, ModelProfileState, PagingMetrics } from '$lib/api/types';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Range from '$lib/design-system/components/Range.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import { formatBytes, formatNumber } from '$lib/format';
	import '$lib/i18n/messages/he-help';
	import type { RowMark } from '$lib/state/row-marks.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import { cacheFixed, cacheScale, cacheStart, toGigabytes, toMib } from './expert-cache';
	import NumberInput from './NumberInput.svelte';

	interface Props {
		settings: ModelProfileState;
		// The counters of the running model.
		paging: PagingMetrics | null | undefined;
		mark: Partial<RowMark>;
		onSave: (changes: Partial<ModelProfile>) => void;
		onApply: (mib: number) => void;
	}

	let { settings, paging, mark, onSave, onApply }: Props = $props();
	const i18n = useI18n();
	const explain = useExplain();
	const uid = $props.id();
	const MIB = 1024 * 1024;

	const profile = $derived(settings.profile);
	const plan = $derived(settings.recommendation);
	const applied = $derived(settings.applied_profile);
	const fixed = $derived(cacheFixed(profile));
	const scale = $derived(cacheScale(plan));
	const saved = $derived(profile.cache);
	const running = $derived(paging?.enabled ? paging : undefined);

	// The size under the pointer, in gigabytes. It stays until the manager answers with it, so an earlier answer does not move the slider back.
	let draft = $state<number | null>(null);
	$effect(() => {
		if (draft !== null && toMib(draft) === saved) draft = null;
	});
	const shown = $derived(draft ?? toGigabytes(saved));

	const size = (mib: number) => formatBytes(i18n.locale, mib * MIB);
	const gigabytes = (value: number) => formatNumber(i18n.locale, value) + i18n.t('page.gb');
	const live = $derived(fixed && running && applied && cacheFixed(applied) && applied.cache_policy === 'hybrid' && applied.cache !== toMib(shown));

	const planned = $derived(profile.mode === 'os' || profile.mode === 'off' || fixed || plan.fits_in_ram ? undefined : explain('row.cachePlanned', { size: size(running && applied ? applied.cache : plan.cache_mib) }));

	function commit(value: number) {
		draft = value;
		if (toMib(value) !== saved) onSave({ cache_mode: 'fixed', cache: toMib(value) });
	}

	function choose(value: 'auto' | 'fixed') {
		draft = null;
		onSave(value === 'auto' ? { cache_mode: 'auto' } : { cache_mode: 'fixed', cache: cacheStart(plan) });
	}
</script>

<SettingRow icon="layers" title={i18n.t('row.cache')} help={planned ? `${i18n.t('row.cacheDesc')}\n${planned.help}` : i18n.t('row.cacheDesc')} {...mark}>
	{#snippet extra()}
		<div id="{uid}-notes" data-cache-notes>
			{#if profile.mode === 'os' || profile.mode === 'off'}
				<p>{i18n.t('row.cacheUnused')}</p>
			{:else if fixed}
				<p>{i18n.t('row.cacheRange', { min: gigabytes(scale.min), max: gigabytes(scale.max), size: size(plan.cache_recommended_mib) })}</p>
				{#if plan.fits_in_ram}<p>{i18n.t('row.cacheAll')}</p>{/if}
				{#if toMib(shown) > plan.cache_room_mib}<p class="over">{i18n.t('row.cacheOver', { size: size(plan.cache_room_mib) })}</p>{/if}
			{:else}
				<p>{planned ? planned.short : i18n.t('row.cacheAll')}</p>
			{/if}
			{#if running}<p>{i18n.t('row.cacheUsed', { used: formatBytes(i18n.locale, running.cache_committed_bytes), limit: formatBytes(i18n.locale, running.cache_limit_bytes) })}</p>{/if}
		</div>
		{#if live}<LinkButton onclick={() => onApply(toMib(shown))}>{i18n.t('row.cacheApply')}</LinkButton>{/if}
	{/snippet}
	{#snippet control({ titleId })}
		<div class="cache-ctl">
			<Segmented
				options={[
					{ value: 'auto', label: i18n.t('row.memoryAuto') },
					{ value: 'fixed', label: i18n.t('row.cacheFixed') }
				]}
				value={fixed ? 'fixed' : 'auto'}
				labelledby={titleId}
				describedby="{uid}-notes"
				onchange={choose}
			/>
			{#if fixed}
				<div class="size">
					<NumberInput decimal value={shown} min={scale.min} max={scale.max} labelledby={titleId} describedby="{uid}-notes" onCommit={commit} /><span class="muted">{i18n.t('page.gb')}</span>
				</div>
				{#if scale.max > scale.min}
					<Range
						output={false}
						min={scale.min}
						max={scale.max}
						step={0.1}
						unit={i18n.t('page.gb')}
						format={(value) => formatNumber(i18n.locale, value)}
						bind:value={() => shown, (value) => (draft = value)}
						aria-labelledby={titleId}
						aria-describedby="{uid}-notes"
						onchange={() => commit(shown)}
					/>
				{/if}
			{/if}
		</div>
	{/snippet}
</SettingRow>

<style>
	p { margin: 0; }
	.over { color: var(--warning); }
	.cache-ctl { display: grid; justify-items: start; gap: 10px; }
	.size { display: flex; align-items: center; gap: 8px; }
</style>
