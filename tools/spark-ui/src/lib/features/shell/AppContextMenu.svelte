<script lang="ts">
	import { ContextMenu } from 'bits-ui';
	import { linkOf, selectedTextAt, textFieldOf, type TextField } from '$lib/design-system/context-place';
	import { floatingPadding } from '$lib/design-system/frame';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import MenuSeparator from '$lib/design-system/components/MenuSeparator.svelte';
	import MenuSurface from '$lib/design-system/components/MenuSurface.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';

	// The right-click menu of the whole app (wave UI-8.2). The window shows no menu of Edge, so this one answers each right
	// click that no row or message took: in a text field (cut, copy, paste, select all), on selected text (copy), on a link
	// (open, copy the link). Anywhere else there is no menu at all.
	type Place =
		| { kind: 'field'; field: TextField; start: number | null; end: number | null; writable: boolean; selected: boolean }
		| { kind: 'text'; text: string; from: EventTarget | null }
		| { kind: 'link'; link: HTMLAnchorElement };

	const scope = useUiScope();
	const i18n = useI18n();
	const toast = useToast();
	let open = $state(false);
	let place = $state.raw<Place | null>(null);
	let anchor = $state<HTMLElement | null>(null);
	// Where the focus was before the menu, to give it back.
	let before: HTMLElement | null = null;

	function placeOf(target: EventTarget | null): Place | null {
		const field = textFieldOf(target);
		if (field) {
			const { selectionStart: start, selectionEnd: end } = field;
			// A number field has no selection the page can read: it counts as selected when it has a value.
			const selected = start === null ? field.value !== '' : start !== end;
			return { kind: 'field', field, start, end, writable: !field.readOnly && !field.disabled, selected: selected && field.type !== 'password' };
		}
		const text = selectedTextAt(target);
		if (text) return { kind: 'text', text, from: target };
		const link = linkOf(target);
		return link ? { kind: 'link', link } : null;
	}

	$effect(() => {
		// The bubbling phase: a row or a message with a menu of its own took the click first (and prevented the default).
		function onContextMenu(event: MouseEvent) {
			if (event.defaultPrevented) return;
			event.preventDefault();
			const found = placeOf(event.target);
			if (!found || !anchor) return;
			place = found;
			before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
			// The menu part opens at the point of a context menu event on its trigger. Svelte handles the event at the root of
			// the app, so it has to bubble; the trigger prevents its default, so this listener lets it pass.
			anchor.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: event.clientX, clientY: event.clientY }));
		}
		document.addEventListener('contextmenu', onContextMenu);
		return () => document.removeEventListener('contextmenu', onContextMenu);
	});

	// The field gets its focus and its selection back, so the command works on what the user had selected.
	function restore(field: TextField, start: number | null, end: number | null) {
		field.focus({ preventScroll: true });
		if (start !== null && end !== null) field.setSelectionRange(start, end);
	}

	function command(name: 'cut' | 'copy') {
		if (place?.kind !== 'field') return;
		restore(place.field, place.start, place.end);
		if (!document.execCommand(name)) toast.show(i18n.t('ctx.copyFailed'), { tone: 'error' });
	}

	async function paste() {
		if (place?.kind !== 'field') return;
		const { field, start, end } = place;
		let text: string;
		try {
			text = await navigator.clipboard.readText();
		} catch {
			toast.show(i18n.t('ctx.pasteFailed'), { tone: 'error' });
			return;
		}
		restore(field, start, end);
		// insertText keeps the undo history of the field and tells the page that the value changed.
		document.execCommand('insertText', false, text);
	}

	function selectAll() {
		if (place?.kind !== 'field') return;
		place.field.focus({ preventScroll: true });
		place.field.select();
	}

	// An optional parameter breaks the type stripping of Svelte here, so the note has a default. The page hears of the copy of
	// selected text as it does of Ctrl+C.
	async function copy(text: string, done = '', from: EventTarget | null = null) {
		try {
			await navigator.clipboard.writeText(text);
			if (done) toast.show(done);
			from?.dispatchEvent(new ClipboardEvent('copy', { bubbles: true }));
		} catch {
			toast.show(i18n.t('ctx.copyFailed'), { tone: 'error' });
		}
	}

	function closeFocus(event: Event) {
		event.preventDefault();
		if (place?.kind === 'field') restore(place.field, place.field.selectionStart, place.field.selectionEnd);
		else if (before?.isConnected) before.focus({ preventScroll: true });
	}

	// The trigger part makes its element focusable. The point is not a control, so it stays out of the focus order.
	function withoutFocus(props: Record<string, unknown>): Record<string, unknown> {
		const { tabindex: _, ...rest } = props;
		return rest;
	}

	const label = $derived(place?.kind === 'field' ? i18n.t('ctx.fieldMenu') : place?.kind === 'text' ? i18n.t('ctx.textMenu') : i18n.t('ctx.linkMenu'));
</script>

<ContextMenu.Root bind:open dir={scope.dir}>
	<ContextMenu.Trigger>
		{#snippet child({ props })}
			<!-- Not a control: an empty point the menu opens from. The events of the page reach it in code only. -->
			<div {...withoutFocus(props)} bind:this={anchor} class="ctx-anchor" aria-hidden="true"></div>
		{/snippet}
	</ContextMenu.Trigger>
	<ContextMenu.Portal to={scope.portal}>
		<ContextMenu.Content side={scope.dir === 'rtl' ? 'left' : 'right'} collisionPadding={floatingPadding} preventScroll={false} strategy="fixed" aria-label={label} onCloseAutoFocus={closeFocus}>
			{#snippet child({ wrapperProps, props })}
				<div {...wrapperProps}>
					<MenuSurface {props} onClose={() => (open = false)}>
						{#if place?.kind === 'field'}
							<MenuItem icon="cut" disabled={!place.writable || !place.selected} onSelect={() => command('cut')}>{i18n.t('ctx.cut')}</MenuItem>
							<MenuItem icon="copy" disabled={!place.selected} onSelect={() => command('copy')}>{i18n.t('ctx.copy')}</MenuItem>
							<MenuItem icon="paste" disabled={!place.writable} onSelect={() => void paste()}>{i18n.t('ctx.paste')}</MenuItem>
							<MenuSeparator />
							<MenuItem icon="select" disabled={place.field.value === ''} onSelect={selectAll}>{i18n.t('ctx.selectAll')}</MenuItem>
						{:else if place?.kind === 'text'}
							{@const { text, from } = place}
							<MenuItem icon="copy" onSelect={() => void copy(text, '', from)}>{i18n.t('ctx.copy')}</MenuItem>
						{:else if place?.kind === 'link'}
							{@const link = place.link}
							<MenuItem icon="external" onSelect={() => link.click()}>{i18n.t('ctx.openLink')}</MenuItem>
							<MenuItem icon="link" onSelect={() => void copy(link.href, i18n.t('ctx.linkCopied'))}>{i18n.t('ctx.copyLink')}</MenuItem>
						{/if}
					</MenuSurface>
				</div>
			{/snippet}
		</ContextMenu.Content>
	</ContextMenu.Portal>
</ContextMenu.Root>

<style>
	.ctx-anchor { position: fixed; inset-block-start: 0; inset-inline-start: 0; width: 0; height: 0; pointer-events: none; }
</style>
