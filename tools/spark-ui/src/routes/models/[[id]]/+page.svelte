<script lang="ts">
	import { page } from '$app/state';
	import ModelPage from '$lib/features/models/ModelPage.svelte';
	import ModelsScreen from '$lib/features/models/ModelsScreen.svelte';
</script>

{#if page.params.id}
	{#key page.params.id}
		<ModelPage id={page.params.id} />
	{/key}
{:else}
	<ModelsScreen tab="library" />
{/if}
