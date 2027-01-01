<script lang="ts">
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import LogEvents from './LogEvents.svelte';
	import LogText from './LogText.svelte';

	// The logs: what happened, event by event, or everything that the engine wrote.
	interface Props {
		// Only the events of this request.
		request: string;
		// The user came here from the list of requests, so the way back leads there.
		fromList: boolean;
	}

	let { request = $bindable(), fromList }: Props = $props();
	const i18n = useI18n();
	let view = $state<'events' | 'text'>('events');
	const options = $derived([
		{ value: 'events' as const, label: i18n.t('logs.events') },
		{ value: 'text' as const, label: i18n.t('logs.text') }
	]);
</script>

{#snippet views()}<Segmented size="sm" {options} bind:value={view} label={i18n.t('logs.viewAs')} />{/snippet}
{#if view === 'events'}<LogEvents {views} {fromList} bind:request />{:else}<LogText {views} />{/if}
