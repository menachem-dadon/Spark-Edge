<script lang="ts">
	import { Popover } from 'bits-ui';
	import { untrack, type Snippet } from 'svelte';
	import { useUiScope } from '$lib/state/ui-scope';
	import { floatingPadding, focusFirstField, keepOnTitlebar, shake } from '../frame';
	import { leaves } from '../leaves';

	// A small form beside the thing it changes, such as a new name for a model. The screen behind it stays in sight.
	interface Props {
		open: boolean;
		title: string;
		// What the form stands beside.
		anchor: HTMLElement | null;
		side?: 'top' | 'bottom';
		// In pixels. A narrow window makes it smaller.
		width?: number;
		children: Snippet;
		// The buttons, with the main one last.
		footer?: Snippet;
		onOpenChange: (open: boolean) => void;
		// Puts the focus somewhere else when the form closes. True keeps it there; false gives it back to where it was.
		onCloseFocus?: () => boolean;
	}

	let { open, title, anchor, side = 'bottom', width = 380, children, footer, onOpenChange, onCloseFocus }: Props = $props();
	const scope = useUiScope();
	const uid = $props.id();
	const out = leaves(() => scope.portal);
	let frame = $state<HTMLElement | null>(null);
	let body = $state<HTMLElement | null>(null);
	let typed = false;

	$effect(() => {
		if (open) typed = false;
	});
	$effect(() => {
		if (scope.away && untrack(() => open)) untrack(() => onOpenChange(false));
	});

	function closeFocus(event: Event) {
		if (onCloseFocus?.()) event.preventDefault();
	}

	function pressBeside(event: Event) {
		keepOnTitlebar(event);
		if (event.defaultPrevented || !typed) return;
		event.preventDefault();
		shake(frame);
	}

	// forceMount is not an HTML attribute, and the mark of a popover says that the reader does not work in it (chat/focus.ts).
	// Rest keeps the symbol keys (the ref attachment).
	function attributes(props: Record<string, unknown>): Record<string, unknown> {
		const { forceMount: _, 'data-popover-content': __, ...rest } = props;
		return rest;
	}
</script>

<Popover.Root bind:open={() => open, onOpenChange}>
	<Popover.Portal to={scope.portal}>
		<!-- The layer that holds the form runs from left to right in every language. -->
		<Popover.Content align={scope.dir === 'rtl' ? 'end' : 'start'} {side} customAnchor={anchor} sideOffset={6} collisionPadding={floatingPadding} aria-labelledby="{uid}-title" onOpenAutoFocus={(event) => focusFirstField(event, body)} onCloseAutoFocus={closeFocus} onInteractOutside={pressBeside}>
			{#snippet child({ wrapperProps, props })}
				<div {...wrapperProps}>
					<div {...attributes(props)} role="dialog" data-form-popover data-fades="menu" class="form-pop" style:width="{width}px" dir={scope.dir} lang={scope.locale} bind:this={frame} {@attach out}>
						<h2 id="{uid}-title">{title}</h2>
						<div class="form-pop-body" bind:this={body} oninput={() => (typed = true)}>{@render children()}</div>
						{#if footer}<div class="form-pop-foot">{@render footer()}</div>{/if}
					</div>
				</div>
			{/snippet}
		</Popover.Content>
	</Popover.Portal>
</Popover.Root>

<style>
	/* Never taller than the room the window has; the fields scroll and the buttons stay. */
	.form-pop { display: flex; flex-direction: column; max-width: var(--bits-floating-available-width, 100vw); max-height: var(--bits-floating-available-height, none); background: var(--float); color: var(--text); border: 1px solid transparent; border-radius: var(--r-m); box-shadow: var(--float-shadow); }
	.form-pop:focus { outline: none; }
	h2 { flex: none; margin: 0; padding: 14px 16px 10px; font-size: 14px; font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; }
	.form-pop-body { min-height: 0; overflow: auto; scrollbar-gutter: stable; overscroll-behavior: contain; display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; align-content: start; padding-block: 2px 14px; padding-inline: 16px calc(16px - var(--bar, 0px)); }
	.form-pop-foot { flex: none; display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 8px; padding: 10px 16px; border-top: 1px solid var(--border); }
	.form-pop-foot :global(.grow) { flex: 1; }
</style>
