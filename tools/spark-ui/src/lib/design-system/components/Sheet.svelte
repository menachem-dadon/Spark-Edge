<script lang="ts">
	import { Dialog } from 'bits-ui';
	import type { Snippet } from 'svelte';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import { keepOnTitlebar } from '../frame';
	import IconButton from './IconButton.svelte';

	interface Props {
		open?: boolean;
		title: string;
		// A tile before the title, for example the app tile of an agent.
		tile?: Snippet;
		children: Snippet;
		footer?: Snippet;
		onOpenChange?: (open: boolean) => void;
		// Puts the focus somewhere else when the sheet closes. True keeps it there; false gives it back to where it was.
		onCloseFocus?: () => boolean;
	}

	let { open = $bindable(false), title, tile, children, footer, onOpenChange, onCloseFocus }: Props = $props();
	const scope = useUiScope();
	const i18n = useI18n();
	let body = $state<HTMLElement | null>(null);

	function closeFocus(event: Event) {
		if (onCloseFocus?.()) event.preventDefault();
	}

	// The first field in the body gets focus, as the user opened the sheet to fill it. With no field, the close button does.
	function focusFirstField(event: Event) {
		const field = body?.querySelector<HTMLElement>('input:not([type=checkbox]):not([type=radio]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])');
		if (!field) return;
		event.preventDefault();
		field.focus();
	}
</script>

<Dialog.Root bind:open {onOpenChange}>
	<Dialog.Portal to={scope.portal}>
		<Dialog.Content onOpenAutoFocus={focusFirstField} onCloseAutoFocus={closeFocus} onInteractOutside={keepOnTitlebar}>
			{#snippet child({ props })}
				<div class="sheet-overlay" dir={scope.dir} lang={scope.locale}>
					<div {...props} class="sheet">
						<div class="sheet-head">
							{@render tile?.()}
							<Dialog.Title>{#snippet child({ props: titleProps })}<h2 {...titleProps}>{title}</h2>{/snippet}</Dialog.Title>
							<Dialog.Close>
								{#snippet child({ props: closeProps })}<IconButton {...closeProps} icon="x" size="sm" label={i18n.t('common.close')} />{/snippet}
							</Dialog.Close>
						</div>
						<div class="sheet-body" bind:this={body}>{@render children()}</div>
						{#if footer}<div class="sheet-foot">{@render footer()}</div>{/if}
					</div>
				</div>
			{/snippet}
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>

<style>
	/* Under the title bar: the window buttons stay in sight and work. */
	.sheet-overlay { position: fixed; inset: var(--title-h) 0 0; z-index: 75; background: var(--overlay); display: flex; justify-content: flex-end; animation: fade var(--m-dialog) var(--ease); }
	.sheet { width: 540px; max-width: calc(100vw - 80px); height: 100%; background: var(--surface); color: var(--text); box-shadow: var(--shadow); display: flex; flex-direction: column; animation: sheet-in var(--m-panel) var(--ease); }
	.sheet:dir(rtl) { animation-name: sheet-in-rtl; }
	@keyframes sheet-in { from { transform: translateX(28px); opacity: 0; } to { transform: none; opacity: 1; } }
	@keyframes sheet-in-rtl { from { transform: translateX(-28px); opacity: 0; } to { transform: none; opacity: 1; } }
	.sheet-head { display: flex; align-items: center; gap: 12px; padding-block: 16px; padding-inline: 18px 20px; border-bottom: 1px solid var(--border); }
	.sheet-head h2 { font: 600 18px/1.3 var(--font-display); margin: 0; flex: 1; }
	.sheet-body { flex: 1; overflow: auto; padding: 20px; display: grid; gap: 18px; align-content: start; }
	.sheet-foot { display: flex; gap: 8px; align-items: center; padding: 14px 20px; border-top: 1px solid var(--border); }
	.sheet-foot :global(.grow) { flex: 1; }
</style>
