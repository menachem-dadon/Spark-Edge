<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import { useUiScope } from '$lib/state/ui-scope';
	import { holdPage } from '../frame';
	import { leaves } from '../leaves';

	// The panel of an action menu. The menu parts give it their props: role, id, keyboard handling.
	interface Props {
		props: Record<string, unknown>;
		children: Snippet;
		onClose: () => void;
	}

	let { props, children, onClose }: Props = $props();
	const scope = useUiScope();
	const out = leaves(() => scope.portal);
	// The menu parts pass forceMount too. It is not an HTML attribute. Rest keeps the symbol keys (the ref attachment).
	const attributes = $derived.by(() => {
		const { forceMount: _, ...rest } = props;
		return rest;
	});
	const open = $derived(props['data-state'] === 'open');
	$effect(() => (open ? holdPage() : undefined));
	$effect(() => {
		if (open && scope.away) untrack(onClose);
	});
	// Every opening starts with the first page of the menu, also one that turns it back on its way out.
	let openings = $state(0);
	$effect.pre(() => {
		if (open) untrack(() => (openings += 1));
	});
	// A menu that closes lets go of the pointer. Its item takes that for a pointer that left it, and would move the focus back here.
	const quiet = (event: Event) => open || event.stopPropagation();
</script>

<div {...attributes} onpointerleavecapture={quiet} data-fades="menu" class="ctx" dir={scope.dir} lang={scope.locale} {@attach out}>{#key openings}{@render children()}{/key}</div>

<style>
	/* Above the page and the dialogs. The menu part gives this layer to its wrapper too. */
	.ctx { position: relative; z-index: 90; width: 240px; background: var(--float); color: var(--text); border: 1px solid transparent; border-radius: var(--r-m); box-shadow: var(--float-shadow); padding: 6px; }
	.ctx:focus { outline: none; }
</style>
