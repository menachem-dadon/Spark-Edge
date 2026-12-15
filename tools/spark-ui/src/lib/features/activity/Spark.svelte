<script lang="ts">
	import { useI18n } from '$lib/state/ui-scope';
	import { sparkPoints } from './chart';

	// The small line at the bottom of a card: how the number moved lately. The card has the number itself, so screen readers skip it.
	interface Props {
		values: readonly number[];
	}

	let { values }: Props = $props();
	const i18n = useI18n();
	const HEIGHT = 28;

	let wide = $state(0);
	const width = $derived(Math.max(120, Math.round(wide)));
	const points = $derived(values.length > 1 ? sparkPoints(values, width, HEIGHT, i18n.dir === 'rtl') : []);
	const last = $derived(points.at(-1));
</script>

<div class="spark" bind:clientWidth={wide}>
	<svg viewBox="0 0 {width} {HEIGHT}" aria-hidden="true" focusable="false">
		{#if last}
			<polyline class="spark-de" points={points.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')} />
			<circle class="spark-now" cx={last.x} cy={last.y} r="4" />
		{/if}
	</svg>
</div>

<style>
	.spark { height: 28px; margin-top: 4px; }
	svg { width: 100%; height: 28px; display: block; }
	.spark-de { fill: none; stroke: var(--control-border); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
	.spark-now { fill: var(--accent); stroke: var(--surface); stroke-width: 2; }
</style>
