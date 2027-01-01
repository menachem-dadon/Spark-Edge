<script lang="ts">
	import { fade } from 'svelte/transition';
	import Fill from '$lib/design-system/components/Fill.svelte';
	import { FADE_MS, reducedMotion } from '$lib/design-system/motion';
	import { loadFraction } from '$lib/state/engine';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';

	// While a model loads, its button fills with color behind the words, so nothing in the button moves. This lies in the frame of
	// the button, which is position: relative. The percent is in the button itself (ModelPicker.svelte).
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const active = $derived(chat.active);
	const fraction = $derived(loadFraction(live.models.find((model) => model.id === active.id)?.status));
	const name = $derived(live.library?.models.find((model) => model.id === active.id)?.display_name ?? active.id);
</script>

{#if active.state === 'loading'}
	<span class="load-fill" dir="ltr" role="progressbar" aria-label={i18n.t('chat.loadOf', { model: name })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(fraction * 100)} out:fade={{ duration: reducedMotion() ? FADE_MS : 300 }}>
		<!-- Another model starts from nothing: its bar does not run back from where the last one stopped. -->
		{#key active.id}<Fill value={fraction} />{/key}
	</span>
{/if}

<style>
	.load-fill { position: absolute; inset: -1px; overflow: hidden; border-radius: inherit; --corner: inherit; pointer-events: none; }
	.load-fill :global(.fill) { border-radius: 0; border-inline-end: 2px solid var(--accent); background: color-mix(in srgb, var(--accent) 26%, transparent); }
</style>
