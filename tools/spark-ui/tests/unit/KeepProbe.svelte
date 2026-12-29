<script lang="ts">
	import { untrack } from 'svelte';
	import Keep from '$lib/design-system/components/Keep.svelte';
	import { setUiScope } from '$lib/state/ui-scope';
	import KeepProbeInside from './KeepProbeInside.svelte';

	// A screen that another one covers, for long-lists.test.ts.
	let { shown, count, log, portal }: { shown: boolean; count: number; log: (text: string) => void; portal?: HTMLElement } = $props();
	setUiScope({ locale: 'he', dir: 'rtl', theme: 'light', level: 'basic', portal: untrack(() => portal) });
</script>

<Keep {shown}><KeepProbeInside {count} {log} /></Keep>
