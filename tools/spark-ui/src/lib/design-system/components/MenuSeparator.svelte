<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
</script>

<DropdownMenu.Separator>
	{#snippet child({ props })}<div {...props} class="menu-sep"></div>{/snippet}
</DropdownMenu.Separator>

<style>
	.menu-sep { height: 1px; background: var(--border); margin: 4px 6px; }
</style>
