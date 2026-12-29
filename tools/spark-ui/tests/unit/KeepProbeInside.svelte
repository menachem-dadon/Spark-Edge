<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { useUiScope } from '$lib/state/ui-scope';

	let { count, log }: { count: number; log: (text: string) => void } = $props();
	const scope = useUiScope();
	onMount(() => log('made'));
	onDestroy(() => log('gone'));
	$effect(() => log(`count ${count}`));
	$effect(() => log(scope.away ? 'away' : 'here'));
</script>

<p>{count}</p>
