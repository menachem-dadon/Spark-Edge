<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Mover, springs } from '../motion';

	// The edge between a side panel and what is beside it. The user drags it, or moves it with the arrows, to give the panel another
	// width. A double click brings back the width that the program gives.
	interface Props {
		label: string;
		// The id of the panel.
		controls: string;
		// The width of the panel now, the smallest, the largest and the one that the program gives, in pixels.
		width: number;
		min: number;
		max: number;
		normal: number;
		// The panel stands at the start or at the end of its row.
		at: 'start' | 'end';
		// While the edge moves, for every picture. Null when it stands.
		onMove: (width: number | null) => void;
		// The new width, once. Null: the user wants the width that the program gives.
		onDone: (width: number | null) => void;
	}

	let { label, controls, width, min, max, normal, at, onMove, onDone }: Props = $props();
	const STEP = 16;
	let edge = $state<HTMLElement | null>(null);
	let grip: { pointer: number; from: number; width: number } | null = $state.raw(null);
	const within = (value: number) => Math.min(max, Math.max(min, value));
	// Pixels to the right for one pixel more.
	const way = () => ((at === 'start') === (document.documentElement.dir !== 'rtl') ? 1 : -1);
	// What to keep when the edge arrives, so a key that is held down does not save every step.
	let kept: { width: number | null } | null = null;
	const mover = new Mover(0, (value) => (mover.moving || grip ? onMove(value) : rest()), () => springs.snappy, 0.3);
	onDestroy(() => {
		mover.stop();
		release();
		rest();
	});

	function rest() {
		const done = kept;
		kept = null;
		if (done) onDone(done.width);
		onMove(null);
	}

	function press(event: PointerEvent) {
		if (event.button !== 0) return;
		edge?.setPointerCapture(event.pointerId);
		mover.stop();
		mover.value = mover.target = width;
		mover.velocity = 0;
		grip = { pointer: event.pointerId, from: event.clientX, width };
		document.documentElement.dataset.sizing = '';
	}

	function drag(event: PointerEvent) {
		if (event.pointerId !== grip?.pointer) return;
		mover.follow(within(grip.width + (event.clientX - grip.from) * way()));
	}

	function release() {
		if (!grip) return;
		grip = null;
		delete document.documentElement.dataset.sizing;
	}

	function letGo(event: PointerEvent) {
		if (event.pointerId !== grip?.pointer) return;
		const { target } = mover;
		const moved = target !== grip.width;
		release();
		mover.stop();
		if (moved) kept = { width: target };
		rest();
	}

	function cancel() {
		if (!grip) return;
		const { width: was } = grip;
		release();
		kept = null;
		mover.settle(was);
	}

	function goTo(value: number | null) {
		if (!mover.moving) mover.value = mover.target = width;
		kept = { width: value === null ? null : within(value) };
		mover.settle(within(value ?? normal));
	}

	function key(event: KeyboardEvent) {
		if (event.key === 'Escape' && grip) {
			event.preventDefault();
			event.stopPropagation();
			cancel();
			return;
		}
		if (event.ctrlKey || event.altKey || event.metaKey) return;
		const from = mover.moving ? mover.target : width;
		const step = event.shiftKey ? 3 * STEP : STEP;
		const wanted = { ArrowRight: from + step * way(), ArrowLeft: from - step * way(), Home: min, End: max, Enter: null }[event.key];
		if (wanted === undefined) return;
		event.preventDefault();
		goTo(wanted);
	}
</script>

<!-- A separator that takes the focus and has a value is a control (ARIA "separator"). -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div bind:this={edge} class="edge" role="separator" tabindex="0" aria-orientation="vertical" aria-label={label} aria-controls={controls} aria-valuenow={Math.round(width)} aria-valuemin={Math.round(min)} aria-valuemax={Math.round(max)} data-at={at} data-held={grip ? '' : undefined}
	onpointerdown={press} onpointermove={drag} onpointerup={letGo} onpointercancel={cancel} onlostpointercapture={cancel} ondblclick={() => goTo(null)} onkeydown={key}></div>

<style>
	.edge { width: 9px; cursor: col-resize; touch-action: none; user-select: none; outline: none; }
	/* The line shows after the pointer stays a moment, not when it only passes. */
	.edge::after { content: ''; position: absolute; inset-block: 0; inset-inline-start: 0; width: 3px; border-radius: 2px; background: var(--accent); opacity: 0; transition: opacity var(--m-fast); }
	.edge:hover::after { opacity: .55; transition-delay: .15s; }
	.edge:is([data-held], :focus-visible)::after { opacity: 1; transition-delay: 0s; }
	.edge:focus-visible::after { outline: 2px solid var(--focus); outline-offset: -2px; }
	@media (forced-colors: active) { .edge::after { background: Highlight; } }
</style>
