<script lang="ts">
	import { Dialog } from 'bits-ui';
	import type { Snippet } from 'svelte';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import { focusFirstField, keepOnTitlebar, shake } from '../frame';
	import { leaves } from '../leaves';
	import { windowOrigin } from '../origin';
	import IconButton from './IconButton.svelte';

	// A window in the middle of the screen for a task with a start and an end. It is as tall as its content, and its main button
	// stands always at the end of the last row.
	interface Props {
		open?: boolean;
		title: string;
		// One question or one field, a form, or something to look at.
		size?: 'small' | 'medium' | 'large';
		// A tile before the title, for example the app tile of an agent.
		tile?: Snippet;
		children: Snippet;
		// The buttons, with the main one last. A "grow" part before them moves a button to the start of the row.
		footer?: Snippet;
		// The form has something that a press beside the window must not lose, such as a chosen file. Typed text counts by itself.
		filled?: boolean;
		onOpenChange?: (open: boolean) => void;
		// Puts the focus somewhere else when the window closes. True keeps it there; false gives it back to where it was.
		onCloseFocus?: () => boolean;
	}

	let { open = $bindable(false), title, size = 'medium', tile, children, footer, filled = false, onOpenChange, onCloseFocus }: Props = $props();
	const scope = useUiScope();
	const i18n = useI18n();
	let frame = $state<HTMLElement | null>(null);
	let body = $state<HTMLElement | null>(null);
	let typed = false;
	// It grows out of the button that opened it, and goes back there.
	let origin = $state('');
	const out = leaves(() => scope.portal);

	$effect.pre(() => {
		if (!open) return;
		typed = false;
		origin = windowOrigin();
	});

	function closeFocus(event: Event) {
		if (onCloseFocus?.()) event.preventDefault();
	}

	function pressBeside(event: Event) {
		keepOnTitlebar(event);
		if (event.defaultPrevented || !(typed || filled)) return;
		event.preventDefault();
		shake(frame);
	}
</script>

<!-- A window of a screen that another one covers shows again together with it. -->
<Dialog.Root bind:open={() => open && !scope.away, (value) => (open = value)} {onOpenChange}>
	<Dialog.Portal to={scope.portal}>
		<Dialog.Content onOpenAutoFocus={(event) => focusFirstField(event, body)} onCloseAutoFocus={closeFocus} onInteractOutside={pressBeside}>
			{#snippet child({ props })}
				<div class="window-overlay" data-state={props['data-state']} data-fades="cover" dir={scope.dir} lang={scope.locale} {@attach out}>
					<div {...props} class={['window', size]} data-fades="window" style:transform-origin={origin} bind:this={frame}>
						<div class="window-head">
							{@render tile?.()}
							<Dialog.Title>{#snippet child({ props: titleProps })}<h2 {...titleProps}>{title}</h2>{/snippet}</Dialog.Title>
							<Dialog.Close>
								{#snippet child({ props: closeProps })}<IconButton {...closeProps} icon="x" size="sm" label={i18n.t('common.close')} />{/snippet}
							</Dialog.Close>
						</div>
						<div class="window-body" bind:this={body} oninput={() => (typed = true)}>{@render children()}</div>
						{#if footer}<div class="window-foot">{@render footer()}</div>{/if}
					</div>
				</div>
			{/snippet}
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>

<style>
	/* Under the title bar: the window buttons stay in sight and work. */
	.window-overlay { position: fixed; inset: var(--title-h) 0 0; z-index: 75; display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); place-items: center; padding: 16px; background: var(--overlay); }
	.window { width: 560px; max-width: 100%; max-height: min(100%, 85vh); min-height: 0; display: flex; flex-direction: column; border-radius: var(--r-m); background: var(--float); color: var(--text); box-shadow: var(--float-shadow); overflow: hidden; border: 1px solid transparent; }
	.window.small { width: 420px; }
	.window.large { width: 760px; }
	.window:focus { outline: none; }
	.window-head { flex: none; display: flex; align-items: center; gap: 12px; padding-block: 16px 12px; padding-inline: 20px 14px; }
	.window-head h2 { flex: 1; min-width: 0; margin: 0; font: 600 20px/1.3 var(--font-display); overflow-wrap: anywhere; }
	.window-body { flex: 0 1 auto; min-height: 0; overflow: auto; scrollbar-gutter: stable; padding-block: 4px 20px; padding-inline: 20px calc(20px - var(--bar, 0px)); display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; align-content: start; }
	.window-foot { flex: none; display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 8px; padding: 12px 20px; border-top: 1px solid var(--border); }
	.window-foot :global(.grow) { flex: 1; }
	/* A low window, for example at 200% zoom, needs its whole height for the form. */
	@media (max-height: 560px) { .window { max-height: 100%; } .window-overlay { padding: 8px; } }
</style>
