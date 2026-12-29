<script lang="ts">
	import { AlertDialog } from 'bits-ui';
	import type { Snippet } from 'svelte';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import { keepOnTitlebar } from '../frame';
	import { leaves } from '../leaves';
	import { windowOrigin } from '../origin';
	import Button from './Button.svelte';

	// Asks before an action that cannot be undone. Esc and "cancel" close it, and nothing happens.
	interface Props {
		open?: boolean;
		title: string;
		confirm: string;
		// The button that changes nothing. "Cancel" when it is not given.
		cancel?: string;
		children: Snippet;
		onConfirm: () => void;
	}

	let { open = $bindable(false), title, confirm, cancel, children, onConfirm }: Props = $props();
	const scope = useUiScope();
	const i18n = useI18n();
	const out = leaves(() => scope.portal);
	let origin = $state('');
	$effect.pre(() => {
		if (open) origin = windowOrigin();
	});
</script>

<AlertDialog.Root bind:open={() => open && !scope.away, (value) => (open = value)}>
	<AlertDialog.Portal to={scope.portal}>
		<AlertDialog.Content onInteractOutside={keepOnTitlebar}>
			{#snippet child({ props })}
				<div class="dialog-overlay" data-state={props['data-state']} data-fades="cover" dir={scope.dir} lang={scope.locale} {@attach out}>
					<div {...props} class="dialog" data-fades="window" style:transform-origin={origin}>
						<AlertDialog.Title>{#snippet child({ props: titleProps })}<h2 {...titleProps}>{title}</h2>{/snippet}</AlertDialog.Title>
						<AlertDialog.Description>{#snippet child({ props: textProps })}<div {...textProps} class="text">{@render children()}</div>{/snippet}</AlertDialog.Description>
						<div class="dialog-foot">
							<AlertDialog.Cancel>{#snippet child({ props: cancelProps })}<Button {...cancelProps}>{cancel ?? i18n.t('common.cancel')}</Button>{/snippet}</AlertDialog.Cancel>
							<Button
								variant="danger"
								onclick={() => {
									open = false;
									onConfirm();
								}}>{confirm}</Button
							>
						</div>
					</div>
				</div>
			{/snippet}
		</AlertDialog.Content>
	</AlertDialog.Portal>
</AlertDialog.Root>

<style>
	.dialog-overlay { position: fixed; inset: var(--title-h) 0 0; z-index: 80; background: var(--overlay); display: grid; place-items: center; }
	.dialog { width: 440px; max-width: calc(100vw - 80px); padding: 20px; border-radius: var(--r-m); background: var(--float); color: var(--text); box-shadow: var(--float-shadow); display: grid; gap: 10px; border: 1px solid transparent; }
	.dialog h2 { font: 600 20px/1.3 var(--font-display); margin: 0; overflow-wrap: anywhere; }
	@media (max-height: 560px) { .dialog { max-height: calc(100vh - 32px); overflow: auto; } }
	.text { font-size: 14px; line-height: 1.65; color: var(--text-2); }
	.text :global(p) { margin: 0; }
	.text :global(p + p) { margin-top: 8px; }
	.dialog-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
</style>
