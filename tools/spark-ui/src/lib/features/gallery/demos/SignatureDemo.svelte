<script lang="ts">
	import Hive from '$lib/design-system/components/Hive.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { icons, type IconName } from '$lib/design-system/icons';

	const names = Object.keys(icons) as IconName[];
</script>

<div class="demo">
	<div class="marks">
		<Hive rings={2} size={13} gap={2.4} lit="ambient" width={160} height={140} />
		<span class="logo-lg" aria-hidden="true"><Hive rings={2} size={7.2} gap={1.3} lit="all" width={64} height={58} logo /></span>
	</div>
	<ul class="icons">
		{#each names as name (name)}<li title={name}><Icon {name} /><span class="ltr">{name}</span></li>{/each}
	</ul>
</div>

<style>
	.demo { display: grid; gap: 18px; }
	.marks { display: flex; align-items: center; gap: 24px; }
	.logo-lg { width: 84px; height: 84px; border-radius: 22px; background: var(--logo-bg); display: grid; place-items: center; box-shadow: inset 0 0 0 1px var(--logo-ring); }
	.icons { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); gap: 6px; }
	.icons li { display: grid; justify-items: center; gap: 4px; padding: 8px 4px; border-radius: 8px; background: var(--surface); border: 1px solid var(--border); color: var(--text); }
	.icons span { font: 10.5px var(--font-mono); color: var(--text-2); }
</style>
