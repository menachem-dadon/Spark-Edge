<script lang="ts">
	import { page } from '$app/state';
	import { api } from '$lib/api/client';
	import { kindInAddress } from '$lib/features/models/kinds';
	import ModelPage from '$lib/features/models/ModelPage.svelte';
	import ModelsScreen from '$lib/features/models/ModelsScreen.svelte';
	import { useLive } from '$lib/state/live.svelte';

	// Whoever looks at the models gets the parts that they miss: sight or hearing. The search runs in the background, its answers
	// come with the library, and one that fails (no internet) changes nothing here.
	const live = useLive();
	const without = $derived((live.library?.models ?? []).filter((model) => model.available && !model.mmproj).map((model) => model.path).join('\n'));
	$effect(() => {
		if (without) void api.findParts().catch(() => undefined);
	});
</script>

{#if page.params.id}
	{#key page.params.id}
		<ModelPage id={page.params.id} />
	{/key}
{:else}
	<ModelsScreen tab="library" kind={kindInAddress(page.url.hash)} />
{/if}
