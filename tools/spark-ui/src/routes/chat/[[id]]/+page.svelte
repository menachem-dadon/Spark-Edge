<script lang="ts">
	import { page } from '$app/state';
	import ChatScreen from '$lib/features/chat/ChatScreen.svelte';
</script>

<ChatScreen id={page.params.id ?? ''} />
