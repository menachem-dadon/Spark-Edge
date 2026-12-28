<script lang="ts">
	import BrandMark from '$lib/design-system/components/BrandMark.svelte';
	import Hive from '$lib/design-system/components/Hive.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { icons, type IconName } from '$lib/design-system/icons';
	import { tip } from '$lib/design-system/tip';

	const names = Object.keys(icons) as IconName[];
</script>

<div class="demo">
	<div class="marks">
		<Hive rings={2} size={13} gap={2.4} lit="ambient" width={160} height={140} />
		<BrandMark size={96} motion="ambient" />
		<BrandMark size={96} tone="mono" />
	</div>
	<ul class="icons">
		{#each names as name (name)}<li {...tip(name)}><Icon {name} /><span class="ltr">{name}</span></li>{/each}
	</ul>
</div>

<style>
	.demo { display: grid; gap: 18px; }
	.marks { display: flex; align-items: center; gap: 24px; }
	.icons { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); gap: 6px; }
	.icons li { display: grid; justify-items: center; gap: 4px; padding: 8px 4px; border-radius: var(--r-s); background: var(--inner); border: 1px solid transparent; color: var(--text); }
	.icons span { font: 12px var(--font-mono); color: var(--text-2); }
</style>
