<script lang="ts">
	import { page } from '$app/state';
	import ModelsScreen from '$lib/features/models/ModelsScreen.svelte';
</script>

<ModelsScreen tab={page.params.tab === 'downloads' ? 'downloads' : 'discover'} />
