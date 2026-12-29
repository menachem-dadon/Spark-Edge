<script lang="ts">
	import { Popover } from 'bits-ui';
	import { untrack, type Snippet } from 'svelte';
	import { useUiScope } from '$lib/state/ui-scope';
	import { floatingPadding } from '../frame';
	import { leaves } from '../leaves';

	// A picker panel that opens from a button: option rows with an explanation, actions and a footer.
	interface Props {
		label: string;
		open?: boolean;
		trigger: Snippet<[{ props: Record<string, unknown> }]>;
		children: Snippet;
		// Links at the bottom, under a separator.
		footer?: Snippet;
		// Where the panel stands: from an edge of the button, or in the middle under it.
		align?: 'start' | 'end' | 'center';
		// The side of the button that it opens to, when there is room.
		side?: 'top' | 'bottom';
		// The part that the panel stands under, when the button is only one side of it.
		anchor?: HTMLElement | null;
		// In pixels. A narrow window makes it smaller.
		width?: number;
		// Puts the focus somewhere else when the panel closes. True keeps it there; false gives it back to the button.
		onCloseFocus?: () => boolean;
		// Puts the focus in the panel when it opens, in place of its first button. Runs when the panel is in place.
		onOpenFocus?: () => void;
	}

	let { label, open = $bindable(false), trigger, children, footer, align = 'end', side = 'bottom', anchor = null, width = 360, onCloseFocus, onOpenFocus }: Props = $props();
	const scope = useUiScope();
	const out = leaves(() => scope.portal);

	$effect(() => {
		if (scope.away) untrack(() => (open = false));
	});

	// The layer that holds the panel runs from left to right in every language.
	const edge = $derived(align === 'start' && scope.dir === 'rtl' ? 'end' : align);

	function closeFocus(event: Event) {
		if (onCloseFocus?.()) event.preventDefault();
	}

	function openFocus(event: Event) {
		if (!onOpenFocus) return;
		event.preventDefault();
		// A quick Esc can close it before that.
		requestAnimationFrame(() => open && onOpenFocus());
	}

	// forceMount is not an HTML attribute. Rest keeps the symbol keys (the ref attachment).
	function attributes(props: Record<string, unknown>): Record<string, unknown> {
		const { forceMount: _, ...rest } = props;
		return rest;
	}
</script>

<Popover.Root bind:open>
	<Popover.Trigger>
		{#snippet child({ props })}{@render trigger({ props })}{/snippet}
	</Popover.Trigger>
	<Popover.Portal to={scope.portal}>
		<Popover.Content align={edge} {side} customAnchor={anchor} sideOffset={6} collisionPadding={floatingPadding} aria-label={label} onOpenAutoFocus={openFocus} onCloseAutoFocus={closeFocus}>
			<!-- The popover part mounts this only while the panel is open (and while it closes). -->
			{#snippet child({ wrapperProps, props })}
				<div {...wrapperProps}>
					<!-- A non-modal dialog, as in the approved design: it holds buttons, not menu items. -->
					<div {...attributes(props)} role="dialog" class="menu" data-fades="menu" style:width="{width}px" dir={scope.dir} lang={scope.locale} {@attach out}>
						{@render children()}
						{#if footer}<div class="menu-sep"></div><div class="menu-foot">{@render footer()}</div>{/if}
					</div>
				</div>
			{/snippet}
		</Popover.Content>
	</Popover.Portal>
</Popover.Root>

<style>
	/* Above the page and the dialogs. The menu part gives this layer to its wrapper too. */
	/* Never taller than the room the window has; a panel that does not fit scrolls. */
	.menu { position: relative; z-index: 90; max-width: var(--bits-floating-available-width, 100vw); max-height: var(--bits-floating-available-height, none); overflow-y: auto; overscroll-behavior: contain; background: var(--float); color: var(--text); border: 1px solid transparent; border-radius: var(--r-m); box-shadow: var(--float-shadow); padding: 6px; }
	.menu:focus { outline: none; }
	.menu-sep { height: 1px; background: var(--border); margin: 6px 4px; }
	.menu-foot { display: flex; justify-content: space-between; align-items: center; padding: 4px 6px 2px; }
</style>
