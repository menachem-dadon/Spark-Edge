<script lang="ts">
	import { Dialog } from 'bits-ui';
	import { tick, untrack } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { keepOnTitlebar } from '$lib/design-system/frame';
	import { lasting } from '$lib/design-system/lasting.svelte';
	import { tip } from '$lib/design-system/tip';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import { createPreview, removePreview } from './preview';

	// A page, a drawing or a diagram of an answer over the whole window, under the title bar. Esc goes back to the same place. A
	// page runs in a closed frame with no origin and no network (preview.ts). A diagram can be made larger, smaller and moved.
	const chat = useChat();
	const i18n = useI18n();
	const scope = useUiScope();
	const MIN = 0.1;
	const MAX = 8;
	// The largest size that a small diagram gets by itself.
	const FIT_MAX = 2;
	const shown = lasting(() => chat.viewer);
	const viewer = $derived(shown.value);
	const title = $derived(viewer?.title ?? i18n.t(viewer?.kind === 'diagram' ? 'chat.diagram' : 'chat.codePreview'));
	// The page tried to load from the internet, and the reader allowed it for this view.
	let blocked = $state(false);
	let allowed = $state(false);
	const online = $derived(viewer?.kind === 'html' && (viewer.online === true || allowed));
	let stage: HTMLElement | null = null;
	let scale = $state(1);
	// The diagram keeps the size of the window until the reader chooses another one.
	let fitted = $state(true);
	let size = { width: 0, height: 0 };

	$effect(() => {
		if (!chat.viewer) return;
		blocked = false;
		allowed = false;
		fitted = true;
	});

	function close() {
		chat.viewer = null;
	}

	function page(code: string, network: boolean): Attachment<HTMLElement> {
		return (node) => {
			const frame = createPreview(code, { online: network, title, onBlocked: () => (blocked = true), onEscape: close });
			node.append(frame);
			return () => removePreview(frame);
		};
	}

	const drawing = () => stage?.querySelector<SVGSVGElement>('.full-art > svg') ?? null;

	function draw(next: number) {
		const svg = drawing();
		if (!svg) return;
		scale = Math.min(MAX, Math.max(MIN, next));
		svg.style.maxWidth = 'none';
		svg.style.width = `${size.width * scale}px`;
		svg.style.height = `${size.height * scale}px`;
	}

	function fit() {
		if (!stage || !size.width || !size.height) return;
		fitted = true;
		const room = getComputedStyle(stage);
		const width = stage.clientWidth - parseFloat(room.paddingLeft) - parseFloat(room.paddingRight);
		const height = stage.clientHeight - parseFloat(room.paddingTop) - parseFloat(room.paddingBottom);
		draw(Math.min(FIT_MAX, width / size.width, height / size.height));
	}

	// The point of the diagram under the pointer, or in the middle, stays in its place.
	function zoom(next: number, at: { x: number; y: number } | null = null) {
		const svg = drawing();
		if (!stage || !svg) return;
		const box = stage.getBoundingClientRect();
		const { x, y } = at ?? { x: box.left + box.width / 2, y: box.top + box.height / 2 };
		const before = svg.getBoundingClientRect();
		const place = { x: (x - before.left) / before.width, y: (y - before.top) / before.height };
		fitted = false;
		draw(next);
		const after = svg.getBoundingClientRect();
		stage.scrollLeft += after.left + place.x * after.width - x;
		stage.scrollTop += after.top + place.y * after.height - y;
	}

	const board: Attachment<HTMLElement> = (node) => {
		stage = node;
		const svg = drawing();
		const box = svg?.viewBox.baseVal;
		const shown = svg?.getBoundingClientRect();
		size = { width: box?.width || shown?.width || 0, height: box?.height || shown?.height || 0 };
		// The size of now must not start this again after every change of it.
		untrack(fit);
		const observer = new ResizeObserver(() => fitted && fit());
		observer.observe(node);
		const wheel = (event: WheelEvent) => {
			if (!event.ctrlKey) return;
			event.preventDefault();
			zoom(scale * Math.exp(-event.deltaY / 400), { x: event.clientX, y: event.clientY });
		};
		node.addEventListener('wheel', wheel, { passive: false });
		return () => {
			observer.disconnect();
			node.removeEventListener('wheel', wheel);
			stage = null;
		};
	};

	let held: { x: number; y: number } | null = $state(null);
	function hold(event: PointerEvent) {
		if (event.button !== 0 || event.pointerType !== 'mouse' || !stage) return;
		stage.setPointerCapture(event.pointerId);
		held = { x: event.clientX, y: event.clientY };
	}

	function move(event: PointerEvent) {
		if (!held || !stage) return;
		stage.scrollLeft -= event.clientX - held.x;
		stage.scrollTop -= event.clientY - held.y;
		held = { x: event.clientX, y: event.clientY };
	}

	function keydown(event: KeyboardEvent) {
		if (viewer?.kind !== 'diagram' || event.ctrlKey || event.altKey || event.metaKey) return;
		if (event.key === '+' || event.key === '=') zoom(scale * 1.25);
		else if (event.key === '-') zoom(scale / 1.25);
		else if (event.key === '0') fit();
		else return;
		event.preventDefault();
	}

	// The arrows move a diagram at once, and Esc closes a page before the reader enters it.
	function openFocus(event: Event) {
		event.preventDefault();
		void tick().then(() => (stage ?? document.querySelector<HTMLElement>('[data-full-close]'))?.focus());
	}
</script>

<Dialog.Root open={chat.viewer !== null} onOpenChange={(open) => !open && close()}>
	<Dialog.Portal to={scope.portal}>
		<Dialog.Content onOpenAutoFocus={openFocus} onInteractOutside={keepOnTitlebar} onkeydown={keydown}>
			{#snippet child({ props })}
				<div {...props} class="full" data-fades="full" dir={scope.dir} lang={scope.locale}>
					<div class="full-head">
						<Dialog.Title>{#snippet child({ props: titleProps })}<h2 {...titleProps}><bdi>{title}</bdi></h2>{/snippet}</Dialog.Title>
						{#if viewer?.kind === 'diagram'}
							<div class="zoom" role="group" aria-label={i18n.t('chat.zoomLevel', { percent: Math.round(scale * 100) })} {...tip(i18n.t('chat.zoomHint'))}>
								<IconButton size="sm" icon="minus" label={i18n.t('chat.zoomOut')} disabled={scale <= MIN} onclick={() => zoom(scale / 1.25)} />
								<bdi class="percent" aria-hidden="true">{Math.round(scale * 100)}%</bdi>
								<IconButton size="sm" icon="plus" label={i18n.t('chat.zoomIn')} disabled={scale >= MAX} onclick={() => zoom(scale * 1.25)} />
								<Button size="sm" variant="ghost" disabled={fitted} onclick={fit}>{i18n.t('chat.zoomFit')}</Button>
							</div>
						{/if}
						<Dialog.Close>
							{#snippet child({ props: closeProps })}<IconButton {...closeProps} data-full-close icon="x" size="sm" label={i18n.t('common.close')} />{/snippet}
						</Dialog.Close>
					</div>
					{#if viewer?.kind === 'html'}
						{#if blocked && !online}
							<div class="net"><Icon name="globe" /><span class="grow">{i18n.t('chat.previewBlocked')}</span><Button size="sm" onclick={() => (allowed = true)}>{i18n.t('chat.previewAllowNet')}</Button></div>
						{/if}
						{#key online}<div class="full-page" {@attach page(viewer.code, online)}></div>{/key}
						<div class="full-foot"><Icon name="lock" />{i18n.t(online ? 'chat.codePreviewNoteOnline' : 'chat.codePreviewNote')}</div>
					{:else if viewer?.kind === 'diagram'}
						<!-- A large diagram scrolls inside, and the keyboard must reach it. Drawn and cleaned by mermaid.ts. -->
						<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
						<div class={['full-stage', held && 'held']} dir="ltr" role="region" aria-label={title} tabindex="0" onpointerdown={hold} onpointermove={move} onpointerup={() => (held = null)} onlostpointercapture={() => (held = null)} {@attach board}>
							<div class="full-art" role="img" aria-label={title}>{@html viewer.svg}</div>
						</div>
					{/if}
				</div>
			{/snippet}
		</Dialog.Content>
	</Dialog.Portal>
</Dialog.Root>

<style>
	/* Under the title bar: the window buttons stay in sight and work. */
	.full { position: fixed; inset: var(--title-h) 0 0; z-index: 75; display: flex; flex-direction: column; background: var(--layer); color: var(--text); }
	.full-head { flex: none; height: 52px; display: flex; align-items: center; gap: 12px; padding-inline: 20px 10px; border-bottom: 1px solid var(--border); background: var(--surface); }
	h2 { flex: 1; min-width: 0; margin: 0; font: 600 16px/1.3 var(--font-display); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.zoom { display: flex; align-items: center; gap: 4px; }
	.percent { min-width: 44px; text-align: center; font-size: 12.5px; color: var(--text-2); font-variant-numeric: tabular-nums; }
	.net { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 8px 20px; border-bottom: 1px solid var(--border); font-size: 12.5px; }
	.grow { flex: 1; min-width: 160px; }
	.full-page { flex: 1; min-height: 0; background: #FFFFFF; }
	.full-page :global(iframe) { display: block; width: 100%; height: 100%; border: 0; }
	.full-stage { flex: 1; min-height: 0; overflow: auto; display: grid; padding: 24px; background: var(--surface); cursor: grab; touch-action: pan-x pan-y; }
	.full-stage:focus-visible { outline-offset: -3px; }
	.held { cursor: grabbing; user-select: none; }
	.full-art { margin: auto; }
	.full-art :global(svg) { display: block; }
	.full-foot { flex: none; display: flex; align-items: center; gap: 8px; padding: 8px 20px; border-top: 1px solid var(--border); background: var(--surface); font-size: 12px; color: var(--text-2); line-height: 1.5; }
	.full-foot :global(svg.i) { width: 14px; height: 14px; flex: none; }
</style>
