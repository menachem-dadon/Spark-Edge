<script lang="ts">
	import { tick, type Component } from 'svelte';

	// The right-click menu of the app loads with the first right click, so the start of the app does not wait for it. That
	// click comes again once the menu is there. AppContextMenu answers the next ones by itself.
	let Menu = $state.raw<Component | null>(null);

	async function first(event: MouseEvent) {
		if (Menu || event.defaultPrevented) return;
		event.preventDefault();
		const { target, clientX, clientY } = event;
		Menu = (await import('./AppContextMenu.svelte')).default;
		await tick();
		target?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY }));
	}
</script>

<svelte:document oncontextmenu={first} />
{#if Menu}<Menu />{/if}
