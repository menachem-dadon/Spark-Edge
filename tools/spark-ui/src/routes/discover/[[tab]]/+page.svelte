<script lang="ts">
	import { page } from '$app/state';
	import { inAddress } from '$lib/features/models/kinds';
	import ModelsScreen from '$lib/features/models/ModelsScreen.svelte';
</script>

<ModelsScreen tab={page.params.tab === 'downloads' ? 'downloads' : 'discover'} find={inAddress(page.url.hash, 'find')} />
