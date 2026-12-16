<script lang="ts">
	import type { Snippet } from 'svelte';
	import { useUiScope } from '$lib/state/ui-scope';

	// The panel of an action menu. The menu parts give it their props: role, id, keyboard handling.
	interface Props {
		props: Record<string, unknown>;
		children: Snippet;
	}

	let { props, children }: Props = $props();
	const scope = useUiScope();
	// The menu parts pass forceMount too. It is not an HTML attribute. Rest keeps the symbol keys (the ref attachment).
	const attributes = $derived.by(() => {
		const { forceMount: _, ...rest } = props;
		return rest;
	});
</script>

<div {...attributes} class="ctx" dir={scope.dir} lang={scope.locale}>{@render children()}</div>

<style>
	/* Above the page, sheets and dialogs. The menu part gives this layer to its wrapper too. */
	.ctx { position: relative; z-index: 90; width: 240px; background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: 12px; box-shadow: var(--shadow); padding: 6px; animation: fade var(--m-menu) var(--ease); }
	.ctx:focus { outline: none; }
</style>
