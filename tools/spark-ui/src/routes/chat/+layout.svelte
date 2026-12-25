<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import ChatScreen from '$lib/features/chat/ChatScreen.svelte';
	import { placeOf } from '$lib/features/chat/places';

	// A conversation, a new one, a project, the prompt library and the recycle bin are the same screen, so the list and the message box stay in their place.
	let { children }: { children: Snippet } = $props();
</script>

<ChatScreen id={page.params.id ?? ''} project={page.params.project ?? ''} place={placeOf(page.route.id)} />
{@render children()}
