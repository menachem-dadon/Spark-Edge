<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
	import type { Snippet } from 'svelte';

	// A titled group of items, for example "Move to project".
	interface Props {
		label: string;
		children: Snippet;
	}

	let { label, children }: Props = $props();
</script>

<DropdownMenu.Group>
	<DropdownMenu.GroupHeading>
		{#snippet child({ props })}<div {...props} class="ctx-label">{label}</div>{/snippet}
	</DropdownMenu.GroupHeading>
	{@render children()}
</DropdownMenu.Group>

<style>
	.ctx-label { font-size: 11.5px; font-weight: 600; color: var(--text-2); padding-block: 6px 4px; padding-inline: 10px; }
</style>
