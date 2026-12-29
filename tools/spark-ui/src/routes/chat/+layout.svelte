<script lang="ts" module>
	import ChatScreen from '$lib/features/chat/ChatScreen.svelte';
	import { chatScreen } from '$lib/features/chat/screen.svelte';

	chatScreen.drawn = ChatScreen;
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';

	// A conversation, a new one, a project, the prompt library and the recycle bin are the same screen, so the list and the message
	// box stay in their place. The layout of the window draws it.
	let { children }: { children: Snippet } = $props();
</script>

{@render children()}
