<script lang="ts">
	import { page } from '$app/state';
	import ToolsScreen from '$lib/features/tools/ToolsScreen.svelte';

	// The built-in tools come first: they work without any setup.
	const tab = $derived(page.params.tab === 'servers' || page.params.tab === 'behavior' ? page.params.tab : 'builtin');
</script>

<ToolsScreen {tab} />
