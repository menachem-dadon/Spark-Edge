<script lang="ts">
	import { hiveLayout } from '../hive';

	interface Props {
		rings?: number;
		size?: number;
		gap?: number;
		width: number;
		height: number;
		// "all" is the logo pattern. "ambient" blinks slowly. A number from 0 to 1 lights that share from the center out.
		lit?: 'all' | 'ambient' | 'none' | number;
		// The small logo tile draws the cells in the logo colors.
		logo?: boolean;
	}

	let { rings = 1, size = 10, gap = 2, width, height, lit = 'none', logo = false }: Props = $props();

	const layout = $derived(hiveLayout(rings, size, gap));
	let on = $state<boolean[]>([]);

	$effect(() => {
		const count = layout.cells.length;
		if (lit === 'all') on = layout.cells.map((_, i) => i !== 3 && i !== 6);
		else if (typeof lit === 'number') on = layout.cells.map((_, i) => i < Math.round(count * lit));
		else if (lit === 'ambient') on = layout.cells.map(() => Math.random() < 0.4);
		else on = layout.cells.map(() => false);
		if (lit !== 'ambient') return;
		const timer = setInterval(() => {
			if (document.documentElement.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
			const i = Math.floor(Math.random() * count);
			on[i] = !on[i];
		}, 700);
		return () => clearInterval(timer);
	});
</script>

<svg class={['hive', logo && 'logo']} viewBox={layout.viewBox} {width} {height} aria-hidden="true" focusable="false">
	{#each layout.cells as cell, i (i)}<polygon class={['cell', on[i] && 'on']} points={cell.points} />{/each}
</svg>

<style>
	.hive { display: block; }
	.cell { fill: var(--hive-off); stroke: var(--hive-stroke); stroke-width: 1; transition: fill .5s var(--ease), filter .5s var(--ease); }
	.cell.on { fill: url(#spark-grad); stroke: transparent; filter: drop-shadow(0 0 3px rgba(56, 189, 248, .55)); }
	.logo .cell { fill: var(--logo-cell); stroke: none; }
	.logo .cell.on { fill: url(#spark-grad); filter: none; }
</style>
