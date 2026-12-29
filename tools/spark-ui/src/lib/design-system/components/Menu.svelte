<script lang="ts">
	import { DropdownMenu } from 'bits-ui';
	import type { Snippet } from 'svelte';
	import { useUiScope } from '$lib/state/ui-scope';
	import { floatingPadding } from '../frame';
	import MenuSurface from './MenuSurface.svelte';

	// An action menu that opens from a button. Arrow keys, Home, End and Escape work inside it.
	interface Props {
		// Names the menu for screen readers, for example "Conversation actions".
		label: string;
		open?: boolean;
		// Renders the button. Spread `props` on it so the menu can open from it.
		trigger: Snippet<[{ props: Record<string, unknown> }]>;
		children: Snippet;
		// Puts the focus somewhere else when the menu closes. True keeps it there; false gives it back to the button.
		onCloseFocus?: () => boolean;
	}

	let { label, open = $bindable(false), trigger, children, onCloseFocus }: Props = $props();
	const scope = useUiScope();

	function closeFocus(event: Event) {
		if (onCloseFocus?.()) event.preventDefault();
	}
</script>

<DropdownMenu.Root bind:open dir={scope.dir}>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}{@render trigger({ props })}{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Portal to={scope.portal}>
		<DropdownMenu.Content align="start" sideOffset={4} collisionPadding={floatingPadding} preventScroll={false} strategy="fixed" aria-label={label} onCloseAutoFocus={closeFocus}>
			<!-- The menu part mounts this only while the menu is open (and while it closes). -->
			{#snippet child({ wrapperProps, props })}
				<div {...wrapperProps}><MenuSurface {props} onClose={() => (open = false)}>{@render children()}</MenuSurface></div>
			{/snippet}
		</DropdownMenu.Content>
	</DropdownMenu.Portal>
</DropdownMenu.Root>
