<script lang="ts">
	import { page } from '$app/state';
	import OpenRequest from '$lib/features/shell/OpenRequest.svelte';
</script>

<OpenRequest token={page.params.token ?? ''} />
