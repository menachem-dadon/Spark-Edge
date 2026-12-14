<script lang="ts">
	import { page } from '$app/state';
	import ToolsScreen from '$lib/features/tools/ToolsScreen.svelte';

	const tab = $derived(page.params.tab === 'builtin' || page.params.tab === 'behavior' ? page.params.tab : 'servers');
</script>

<ToolsScreen {tab} />
