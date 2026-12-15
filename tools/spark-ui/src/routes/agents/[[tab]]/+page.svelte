<script lang="ts">
	import { page } from '$app/state';
	import AgentsScreen from '$lib/features/agents/AgentsScreen.svelte';
</script>

<AgentsScreen tab={page.params.tab === 'saved' ? 'saved' : 'all'} />
