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
<div class="sr-only" role="status" data-said>{#key toaster.said.id}<span>{toaster.said.text}</span>{/key}</div>

<style>
	/* Under the head of the screen, so it does not cover the message box or the buttons of the head. Above every dialog,
	   menu and the wizard, which turn off the clicks of the page: a message under them would never be seen. */
	.toast { position: fixed; top: calc(var(--title-h) + 62px); inset-inline: 0; margin-inline: auto; width: max-content; max-width: calc(100% - 32px); z-index: 95; pointer-events: auto; display: flex; align-items: center; gap: 10px; padding-block: 10px; padding-inline: 14px 16px; border-radius: 12px; background: var(--surface); color: var(--text); border: 1px solid var(--border); box-shadow: var(--shadow); font-size: 13.5px; animation: drop var(--m-dialog) var(--ease); }
	@keyframes drop { from { opacity: 0; translate: 0 -8px; } to { opacity: 1; translate: 0 0; } }
	.toast > :global(svg.i) { color: var(--success); }
	.toast.error > :global(svg.i) { color: var(--danger); }
</style>
