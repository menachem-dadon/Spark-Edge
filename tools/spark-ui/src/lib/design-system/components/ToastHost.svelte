<script lang="ts">
	import { useI18n } from '$lib/state/ui-scope';
	import type { Toaster } from '../toast.svelte';
	import Icon from './Icon.svelte';
	import LinkButton from './LinkButton.svelte';

	interface Props {
		toaster: Toaster;
	}

	let { toaster }: Props = $props();
	const i18n = useI18n();
</script>

<!-- The region stays in the page so screen readers announce each new toast. Pointer and focus events reach it from the toast. -->
<div class="toast-region" role="status" aria-live="polite" aria-atomic="true" onpointerenter={() => toaster.pause()} onpointerleave={() => toaster.resume()} onfocusin={() => toaster.pause()} onfocusout={() => toaster.resume()}>
	{#if toaster.current}
		{#key toaster.current.id}
			<div class={['toast', toaster.current.tone === 'error' && 'error']}>
				<Icon name={toaster.current.tone === 'error' ? 'alert' : 'check'} /><span>{toaster.current.text}</span>
				{#if toaster.current.undo}<LinkButton onclick={() => toaster.undo()}>{i18n.t('common.undo')}</LinkButton>{/if}
				{#if toaster.current.action}<LinkButton onclick={() => toaster.act()}>{toaster.current.action.label}</LinkButton>{/if}
			</div>
		{/key}
	{/if}
</div>

<style>
	.toast { position: fixed; bottom: calc(var(--strip-h) + 18px); inset-inline: 0; margin-inline: auto; width: max-content; max-width: calc(100% - 32px); z-index: 60; display: flex; align-items: center; gap: 10px; padding-block: 10px; padding-inline: 14px 16px; border-radius: 12px; background: var(--surface); color: var(--text); border: 1px solid var(--border); box-shadow: var(--shadow); font-size: 13.5px; animation: rise var(--m-dialog) var(--ease); }
	.toast > :global(svg.i) { color: var(--success); }
	.toast.error > :global(svg.i) { color: var(--danger); }
</style>
