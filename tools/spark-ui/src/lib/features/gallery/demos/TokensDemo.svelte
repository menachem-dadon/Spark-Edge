<script lang="ts">
	import { cssName, palettes, type ColorRole } from '$lib/design-system/tokens';
	import { useUiScope } from '$lib/state/ui-scope';

	const scope = useUiScope();
	const roles = Object.keys(palettes.light) as ColorRole[];
</script>

<ul class="demo">
	{#each roles as role (role)}
		<li><span class="sw" style:background="var({cssName(role)})"></span><span class="ltr name">{cssName(role)}</span><span class="ltr value">{palettes[scope.theme][role]}</span></li>
	{/each}
</ul>

<style>
	.demo { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 6px 14px; }
	li { display: grid; grid-template-columns: 28px minmax(0, 1fr); grid-template-rows: auto auto; column-gap: 8px; align-items: center; }
	.sw { grid-row: span 2; width: 28px; height: 28px; border-radius: var(--r-s); border: 1px solid var(--control-border); }
	.name { font: 12px var(--font-mono); color: var(--text); }
	.value { font: 12px var(--font-mono); color: var(--text-2); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
</style>
