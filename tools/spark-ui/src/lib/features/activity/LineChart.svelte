<script lang="ts">
	import Help from '$lib/design-system/components/Help.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { formatNumber } from '$lib/format';
	import { useI18n } from '$lib/state/ui-scope';
	import { stopwatch } from '$lib/time';
	import { frameOf, nearest, paths, scaleOf } from './chart';

	// One line over the last five minutes: the pointer or the arrow keys show the value of each moment. A table with all of them
	// takes the place of the chart, in the same size.
	interface Props {
		id: string;
		title: string;
		short?: string;
		help?: string;
		unit: string;
		values: readonly (number | null)[];
		stepMs: number;
		// What a moment without a value means, such as "not writing".
		none: string;
	}

	let { id, title, short, help, unit, values, stepMs, none }: Props = $props();
	const i18n = useI18n();

	let wide = $state(0);
	let tipWide = $state(0);
	let point = $state<number | null>(null);
	let focused = $state(false);
	let table = $state(false);
	// Read aloud after a move with the keys.
	let said = $state('');

	const rtl = $derived(i18n.dir === 'rtl');
	const frame = $derived(frameOf(wide));
	const scale = $derived(scaleOf(values, frame, rtl));
	const drawn = $derived(paths(values, scale));
	const empty = $derived(values.every((value) => value === null));
	const last = $derived(values.at(-1) ?? null);
	const end = $derived(values.length - 1);
	const ticks = $derived([
		{ index: 0, inset: 30 },
		{ index: Math.round(end / 2), inset: 0 },
		{ index: end, inset: -14 }
	]);
	const tipStart = $derived(point === null ? 0 : Math.max(0, Math.min(wide - tipWide, (scale.along(point) / frame.width) * wide - tipWide / 2)));

	const number = (value: number) => formatNumber(i18n.locale, value, value >= 10 ? 0 : 1);
	const when = (index: number) => (index >= end ? i18n.t('time.now') : i18n.t('activity.minutesAgo', { time: stopwatch((end - index) * stepMs) }));
	const valueAt = (index: number) => {
		const value = values[index] ?? null;
		return value === null ? none : `${number(value)} ${unit}`;
	};
	const label = $derived(point === null ? i18n.t('activity.chartHelp', { title }) : i18n.t('activity.chartPoint', { title, value: valueAt(point), when: when(point) }));

	function move(event: PointerEvent & { currentTarget: HTMLElement }) {
		const box = event.currentTarget.getBoundingClientRect();
		const across = (rtl ? box.right - event.clientX : event.clientX - box.left) * (frame.width / box.width);
		point = nearest(across, frame, values.length);
	}

	function keydown(event: KeyboardEvent) {
		const step = { ArrowLeft: rtl ? 1 : -1, ArrowRight: rtl ? -1 : 1, Home: -values.length, End: values.length }[event.key];
		if (!step) return;
		event.preventDefault();
		point = Math.max(0, Math.min(end, (point ?? end) + step));
		said = label;
	}
</script>

<div class="chart-card">
	<div class="chart-top">
		<div><h3>{title}{#if help}<Help name={title} text={help} />{/if}</h3><div class="sub">{short}</div></div>
		<LinkButton class="nowrap" onclick={() => (table = !table)}>{i18n.t(table ? 'activity.showChart' : 'activity.showTable')}</LinkButton>
	</div>
	{#if table}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div class="chart-table" id="{id}-table" role="region" tabindex="0" aria-label={title}>
			<table class="tbl">
				<thead><tr><th scope="col">{i18n.t('activity.time')}</th><th scope="col" class="n">{unit}</th></tr></thead>
				<tbody>
					{#each values.map((_, index) => end - index) as index (index)}
						<tr><td>{when(index)}</td><td class="n">{values[index] === null ? none : number(values[index] ?? 0)}</td></tr>
					{/each}
				</tbody>
			</table>
		</div>
	{:else}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
		<div
			class="chart-wrap"
			{id}
			role="img"
			tabindex="0"
			aria-label={label}
			bind:clientWidth={wide}
			onpointermove={move}
			onpointerleave={() => (point = focused ? point : null)}
			onfocus={() => ([focused, point] = [true, end])}
			onblur={() => ([focused, point, said] = [false, null, ''])}
			onkeydown={keydown}
		>
			<svg viewBox="0 0 {frame.width} {frame.height}" aria-hidden="true" focusable="false">
				<!-- With nothing measured there is no scale to read. -->
				{#each empty ? [] : [0, scale.max / 2, scale.max] as tick (tick)}
					<line class="grid-line" x1={rtl ? frame.width - frame.end : frame.start} x2={rtl ? frame.width - frame.start : frame.end} y1={scale.y(tick)} y2={scale.y(tick)} />
					<text class="tick" x={rtl ? frame.width - frame.start + 8 : frame.start - 8} y={scale.y(tick) + 4} text-anchor={rtl ? 'start' : 'end'}>{number(tick)}</text>
				{/each}
				{#each ticks as tick (tick.index)}
					<text class="tick" x={scale.x(tick.index) + (rtl ? -tick.inset : tick.inset)} y={frame.height - 6} text-anchor="middle" style:direction={i18n.dir} style:unicode-bidi="embed">{when(tick.index)}</text>
				{/each}
				<path class="area" d={drawn.area} />
				<path class="line" d={drawn.line} />
				{#each drawn.alone as index (index)}<circle class="alone" cx={scale.x(index)} cy={scale.y(values[index] ?? 0)} r="1.5" />{/each}
				{#if last !== null}
					<circle class="dot" cx={scale.x(end)} cy={scale.y(last)} r="4" />
					<text class="endlbl" x={scale.x(end) + (rtl ? -8 : 8)} y={scale.y(last) + 4} text-anchor={rtl ? 'end' : 'start'}>{number(last)}</text>
				{/if}
				{#if point !== null && !empty}
					<line class="xhair" x1={scale.x(point)} x2={scale.x(point)} y1={frame.top} y2={frame.height - frame.bottom} />
					{#if values[point] !== null && values[point] !== undefined}<circle class="dot" cx={scale.x(point)} cy={scale.y(values[point] ?? 0)} r="4" />{/if}
				{/if}
			</svg>
			{#if empty}<p class="empty">{i18n.t('activity.chartEmpty')}</p>{/if}
			{#if point !== null}
				{@const value = values[point] ?? null}
				<div class="chart-tip" aria-hidden="true" bind:offsetWidth={tipWide} style:inset-inline-start="{tipStart}px">
					<span class="key"></span><b>{value === null ? none : number(value)}</b>{#if value !== null}{unit}{' · '}{/if}{when(point)}
				</div>
			{/if}
		</div>
	{/if}
	<div class="sr-only" aria-live="polite">{said}</div>
</div>

<style>
	.chart-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-card); padding: 14px 16px 10px; min-width: 0; }
	h3 { margin: 0; font-size: 14px; font-weight: 600; }
	.sub { font-size: 12px; color: var(--text-2); margin: 2px 0 8px; }
	.chart-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
	.chart-top :global(.nowrap) { white-space: nowrap; flex: none; }
	.chart-wrap { position: relative; border-radius: var(--r-s); }
	.chart-card { --plot: 170px; }
	svg { display: block; width: 100%; height: var(--plot); direction: ltr; }
	.grid-line { stroke: var(--border); stroke-width: 1; }
	.tick { fill: var(--text-2); font: 12px var(--font); font-variant-numeric: tabular-nums; }
	.endlbl { fill: var(--text); font: 600 12px var(--font); }
	.line { fill: none; stroke: var(--accent); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
	.area { fill: var(--accent); opacity: .1; }
	.dot { fill: var(--accent); stroke: var(--surface); stroke-width: 2; }
	.alone { fill: var(--accent); }
	.xhair { stroke: var(--text-2); stroke-width: 1; }
	.empty { position: absolute; inset: 0 0 24px; display: grid; place-items: center; margin: 0; font-size: 13px; color: var(--text-2); pointer-events: none; }
	.chart-tip { position: absolute; top: 4px; pointer-events: none; background: var(--float); border: 1px solid transparent; border-radius: var(--r-s); box-shadow: var(--float-shadow); padding: 6px 10px; font-size: 12px; color: var(--text-2); white-space: nowrap; display: flex; align-items: center; gap: 8px; }
	.chart-tip b { color: var(--text); font-size: 13px; font-variant-numeric: tabular-nums; }
	.chart-tip .key { width: 12px; height: 2px; border-radius: 2px; background: var(--accent); }
	.chart-table { height: var(--plot); overflow: auto; border-radius: var(--r-s); }
	.chart-table .tbl td, .chart-table .tbl th { padding: 6px 10px; }
	.chart-table thead th { position: sticky; top: 0; }
</style>
