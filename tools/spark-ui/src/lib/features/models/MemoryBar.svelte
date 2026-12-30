<script lang="ts">
	import Fill from '$lib/design-system/components/Fill.svelte';
	import { tip } from '$lib/design-system/tip';
	import { formatBytes } from '$lib/format';
	import { useI18n } from '$lib/state/ui-scope';
	import { division, type FitView } from './fit';
	import { divisionWords, memoryWords } from './fit-words';

	// One bar for every place that says how much memory a model takes. Up to the line it is the memory that models can use, and past
	// the line is what does not go in: striped is read from the SSD, red has no room. All of it is on one scale. Pale is what the model
	// will take, and the full color is what it takes now, so it fills the pale part while the model loads.
	interface Props {
		fit: FitView;
		// How much of the model is loaded, from 0 to 1.
		now?: number;
		// Taller, with the names of the two sides and a line for each part.
		large?: boolean;
	}

	let { fit, now = 0, large = false }: Props = $props();
	const i18n = useI18n();

	const size = (bytes: number) => formatBytes(i18n.locale, bytes);
	const parts = $derived(division(fit));
	const used = $derived(fit.usableBytes > 0 ? Math.min(1, fit.memoryBytes / fit.usableBytes) : 0);
	const tone = $derived(fit.fit === 'tight' ? 'warn' : 'ram');
	const past = $derived(
		fit.missingBytes > 0
			? [{ part: 'none', css: 'bad', bytes: fit.missingBytes }]
			: [
					{ part: 'card', css: 'vram', bytes: fit.vramBytes },
					{ part: 'ssd', css: 'ssd', bytes: fit.driveBytes }
				].filter((item) => item.bytes > 0)
	);
	const loaded = $derived(now >= 1);
	const words = $derived([memoryWords(fit, i18n.locale, i18n.t), divisionWords(fit, i18n.t)].filter(Boolean).join(', '));
	const taken = $derived(Math.min(fit.memoryBytes, fit.usableBytes));
	const lines = $derived.by(() => {
		const list: { css: string; text: string; bytes: number }[] = [];
		const divided = parts.memory < 100;
		list.push({
			css: tone,
			text: fit.missingBytes > 0 ? i18n.t('mem.goesIn') : divided ? i18n.t(loaded ? 'mem.takesPart' : 'mem.willPart', { percent: parts.memory }) : i18n.t(loaded ? 'mem.takes' : 'mem.will'),
			bytes: taken
		});
		if (fit.missingBytes > 0) list.push({ css: 'bad', text: i18n.t('mem.noRoom'), bytes: fit.missingBytes });
		else {
			if (parts.card) list.push({ css: 'vram', text: i18n.t('mem.onCard', { percent: parts.card }), bytes: fit.vramBytes });
			if (parts.drive) list.push({ css: 'ssd', text: i18n.t('mem.onSsd', { percent: parts.drive }), bytes: fit.driveBytes });
			list.push({ css: 'free', text: i18n.t('mem.left'), bytes: Math.max(0, fit.usableBytes - taken) });
		}
		return list;
	});
	const known = $derived(fit.usableBytes > 0);
	// For the tests: percent of the memory, percent of what is past the line, and how much is loaded.
	const data = $derived([`memory:${Math.round(used * 100)}`, ...past.map((item) => (item.part === 'none' ? 'none' : `${item.part}:${item.part === 'card' ? parts.card : parts.drive}`))].join(' '));
</script>

<div class="memory" data-memory-bar={data} data-loaded={Math.round(now * 100)}>
	{#if large && known}
		<div class="zones" aria-hidden="true">
			<span style:flex={fit.usableBytes}>{i18n.t('mem.zone')}</span>
			{#if past.length}<span class="past-zone" style:flex={past.reduce((sum, item) => sum + item.bytes, 0)}>{i18n.t(fit.missingBytes > 0 ? 'mem.zoneNone' : 'mem.zoneSsd')}</span>{/if}
		</div>
	{/if}
	<div class={['mem', large && 'lg']} role="img" aria-label={known ? i18n.t('mem.title', { words }) : i18n.t('mem.zone')} {...tip(known ? i18n.t('mem.title', { words }) : undefined)}>
		<div class="room" style:flex={known ? fit.usableBytes : 1}>
			{#if known}<i class={['plan', tone]} style:inline-size="{used * 100}%"></i><span class={['now', tone]}><Fill value={used * now} brief /></span>{/if}
		</div>
		<i class="line"></i>
		{#each past as item (item.part)}<i class={['past', item.css, loaded && 'full']} style:flex={item.bytes}></i>{/each}
	</div>
	{#if large && known}
		<div class="legend">
			{#each lines as item (item.css)}<div><span class={['sw', item.css]} aria-hidden="true"></span>{item.text}<span class="v">{size(item.bytes)}</span></div>{/each}
		</div>
	{/if}
</div>

<style>
	.memory { min-width: 0; }
	.legend { display: grid; gap: 8px; margin-top: 14px; font-size: 13px; }
	.legend > div { display: flex; align-items: center; gap: 8px; }
	.legend .v { margin-inline-start: auto; font-variant-numeric: tabular-nums; color: var(--text-2); }
	.zones { display: flex; gap: 8px; margin-bottom: 4px; font-size: 12px; color: var(--text-2); }
	.zones span { min-width: 0; white-space: nowrap; }
	.past-zone { text-align: end; }
</style>
