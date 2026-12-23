<script lang="ts">
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import ChatScreen from '$lib/features/chat/ChatScreen.svelte';

	// A conversation, a new one and a project are the same screen, so the list and the message box stay in their place.
	let { children }: { children: Snippet } = $props();
</script>

<ChatScreen id={page.params.id ?? ''} project={page.params.project ?? ''} />
{@render children()}
