<script lang="ts">
	import { ContextMenu } from 'bits-ui';
	import type { Snippet } from 'svelte';
	import { useUiScope } from '$lib/state/ui-scope';
	import { generalFirst } from '../context-place';
	import { floatingPadding } from '../frame';
	import MenuSurface from './MenuSurface.svelte';

	// An action menu that opens with a right click, the Menu key or Shift+F10 on the target.
	interface Props {
		label: string;
		open?: boolean;
		// Renders the area that opens the menu. Spread `props` on it.
		target: Snippet<[{ props: Record<string, unknown> }]>;
		children: Snippet;
		// A right click this menu leaves to the menu of the app (wave UI-8.2). By default: in a text field or on selected text.
		skip?: (event: MouseEvent) => boolean;
		// No menu for now, for example while an answer is still being written. The menu of the app answers instead.
		disabled?: boolean;
		// False for an area that is not a control (a message): the menu does not make it focusable.
		focusable?: boolean;
	}

	let { label, open = $bindable(false), target, children, skip = generalFirst, disabled = false, focusable = true }: Props = $props();
	const scope = useUiScope();

	// Shift+F10 and the Menu key open the menu at the end corner of the target, as a right click there would.
	function withKeyboard(props: Record<string, unknown>): Record<string, unknown> {
		const own = props.onkeydown as ((event: KeyboardEvent) => void) | undefined;
		const opens = props.oncontextmenu as (event: MouseEvent) => void;
		const { tabindex, ...rest } = props;
		return {
			...rest,
			...(focusable ? { tabindex } : {}),
			oncontextmenu(event: MouseEvent) {
				if (!event.defaultPrevented && !skip(event)) opens(event);
			},
			onkeydown(event: KeyboardEvent) {
				own?.(event);
				if (event.defaultPrevented || !((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu')) return;
				event.preventDefault();
				const target = event.currentTarget as HTMLElement;
				const box = target.getBoundingClientRect();
				const x = scope.dir === 'rtl' ? box.right - 12 : box.left + 12;
				target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: box.bottom }));
			}
		};
	}
</script>

<ContextMenu.Root bind:open dir={scope.dir}>
	<ContextMenu.Trigger {disabled}>
		{#snippet child({ props })}{@render target({ props: withKeyboard(props) })}{/snippet}
	</ContextMenu.Trigger>
	<ContextMenu.Portal to={scope.portal}>
		<!-- The menu opens toward the reading direction from the pointer. -->
		<ContextMenu.Content side={scope.dir === 'rtl' ? 'left' : 'right'} collisionPadding={floatingPadding} preventScroll={false} strategy="fixed" aria-label={label}>
			<!-- The menu part mounts this only while the menu is open (and while it closes). -->
			{#snippet child({ wrapperProps, props })}
				<div {...wrapperProps}><MenuSurface {props} onClose={() => (open = false)}>{@render children()}</MenuSurface></div>
			{/snippet}
		</ContextMenu.Content>
	</ContextMenu.Portal>
</ContextMenu.Root>
