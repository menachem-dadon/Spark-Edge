<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import Gallery from '$lib/features/gallery/Gallery.svelte';

	let back = $state('#/chat');
	// The first load has no address before it (its url is null).
	afterNavigate(({ from }) => {
		if (from?.url && from.route.id !== '/gallery') back = from.url.hash || '#/chat';
	});
</script>

<Gallery {back} />
