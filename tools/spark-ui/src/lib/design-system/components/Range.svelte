<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import type { HTMLInputAttributes } from 'svelte/elements';
	import { Mover, springs } from '../motion';

	// A slider for a number, in the look and the feel of LevelSlider: the thumb follows the pointer, and settles on the closest
	// value when it is let go. The value shows over the thumb meanwhile.
	interface Props extends Omit<HTMLInputAttributes, 'type' | 'value' | 'min' | 'max'> {
		value: number;
		// The name shown in the row above the slider, next to the value. In a setting row the row title names it instead.
		label?: string;
		min: number;
		max: number;
		step?: number;
		unit?: string;
		// At this value and above the output shows `unlimitedLabel` instead of the number.
		unlimitedAt?: number;
		unlimitedLabel?: string;
		format?: (value: number) => string;
		// false hides the row above the slider, when a number field next to it shows the value.
		output?: boolean;
	}

	let { value = $bindable(), label, min, max, step = 1, unit = '', unlimitedAt, unlimitedLabel, format, output = true, id, disabled = false, class: className, ...rest }: Props = $props();
	const uid = $props.id();
	const inputId = $derived(id ?? `${uid}-range`);
	const shown = $derived(unlimitedAt !== undefined && value >= unlimitedAt && unlimitedLabel ? unlimitedLabel : (format ? format(value) : String(value)) + unit);

	const THUMB = 20;
	const partOf = (number: number) => (max > min ? Math.min(1, Math.max(0, (number - min) / (max - min))) : 0);
	let track = $state<HTMLElement | null>(null);
	let input = $state<HTMLInputElement | null>(null);
	let dragging = $state(false);
	let before = '';

	// Where the thumb is, from 0 to 1. It can swing a little past its target, and the ends of the track are walls.
	let place = $state(untrack(() => partOf(value)));
	const mover = new Mover(untrack(() => place), (next) => (place = next), () => springs.thumb);
	const WALL = 0.2;
	const drawn = $derived(place > 1 ? 1 + (place - 1) * WALL : place < 0 ? place * WALL : place);
	$effect.pre(() => {
		const next = partOf(value);
		untrack(() => {
			if (!dragging && next !== mover.target) mover.settle(next);
		});
	});
	onDestroy(() => mover.stop());

	function follow(event: PointerEvent) {
		if (!track || !input) return;
		const box = track.getBoundingClientRect();
		const from = getComputedStyle(track).direction === 'rtl' ? box.right - event.clientX : event.clientX - box.left;
		const part = Math.min(1, Math.max(0, (from - THUMB / 2) / (box.width - THUMB)));
		mover.follow(part);
		const last = input.value;
		// The input rounds to a step by itself, as it does for the arrow keys.
		input.value = String(min + part * (max - min));
		if (input.value !== last) input.dispatchEvent(new Event('input', { bubbles: true }));
	}

	function press(event: PointerEvent) {
		if (event.button !== 0 || disabled || !track || !input) return;
		event.preventDefault();
		dragging = true;
		before = input.value;
		track.setPointerCapture(event.pointerId);
		input.focus({ preventScroll: true });
		follow(event);
	}

	function release() {
		if (!dragging || !input) return;
		dragging = false;
		mover.settle(partOf(Number(input.value)));
		if (input.value !== before) input.dispatchEvent(new Event('change', { bubbles: true }));
	}
</script>

<div class={['range-wrap', className]}>
	{#if output}<div class="range-row">{#if label}<label for={inputId}>{label}</label>{:else}<span></span>{/if}<output for={inputId}>{shown}</output></div>{/if}
	<!-- The pointer moves the thumb here; the keyboard and screen readers use the input inside. -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div bind:this={track} class={['slide', dragging && 'drag', disabled && 'off']} style:--place={drawn} onpointerdown={press} onpointermove={(event) => dragging && follow(event)} onpointerup={release} onpointercancel={release}>
		<div class="track"></div>
		<div class="mask"><div class="fill"><div class="paint"></div></div></div>
		<div class="hold"><div class="thumb"></div>{#if dragging}<span class="now" aria-hidden="true"><bdi>{shown}</bdi></span>{/if}</div>
		<input bind:this={input} class="range" id={inputId} type="range" {min} {max} {step} {disabled} bind:value aria-valuetext={shown} {...rest} />
	</div>
</div>

<style>
	.range-row { display: flex; justify-content: space-between; align-items: baseline; font-size: 13px; margin-bottom: 8px; }
	.range-row output { font-variant-numeric: tabular-nums; color: var(--text-2); font-size: 13px; }
	/* As in LevelSlider only "translate" changes while the thumb moves, so a frame needs no layout and no paint. */
	.slide { position: relative; height: 24px; touch-action: pan-y; cursor: pointer; user-select: none; container-type: inline-size; --dir: 1; }
	.slide:dir(rtl) { --dir: -1; }
	.slide.off { opacity: .5; cursor: default; }
	.track, .mask { position: absolute; inset: 5px 0; border-radius: 999px; --corner: round; }
	.track { background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--border); }
	.mask, .fill { overflow: hidden; }
	.fill, .paint { position: absolute; inset: 0; --left: calc((1 - var(--place)) * (100cqw - 20px) * var(--dir)); }
	.fill { border-radius: 999px; --corner: round; translate: calc(-1 * var(--left)) 0; }
	.paint { translate: var(--left) 0; background: linear-gradient(90deg, var(--action), var(--brand)); }
	.paint:dir(rtl) { background: linear-gradient(270deg, var(--action), var(--brand)); }
	.hold { position: absolute; top: 2px; inset-inline-start: 0; width: 20px; height: 20px; translate: calc(var(--place) * (100cqw - 20px) * var(--dir)) 0; }
	.drag :is(.fill, .paint, .hold) { will-change: translate; }
	.thumb { width: 20px; height: 20px; border-radius: 50%; --corner: round; background: #fff; border: 1px solid rgba(15, 23, 42, .16); box-shadow: 0 1px 3px rgba(15, 23, 42, .28); transition: scale var(--m-snappy) var(--spring-snappy); }
	.slide:not(.off):hover .thumb { scale: 1.08; }
	.drag .thumb { scale: 1.16 !important; }
	.now { position: absolute; bottom: calc(100% + 6px); inset-inline-start: 50%; translate: calc(-50% * var(--dir)) 0; padding: 2px 8px; border-radius: var(--r-s); background: var(--text); color: var(--surface); font-size: 12px; font-weight: 600; line-height: 1.5; font-variant-numeric: tabular-nums; white-space: nowrap; pointer-events: none; z-index: 2; transition: opacity 100ms linear, scale var(--m-snappy) var(--spring-snappy); transform-origin: 50% 100%; }
	@starting-style { .now { opacity: 0; scale: .7; } }
	input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; pointer-events: none; }
	.slide:has(input:focus-visible) .track { outline: 2px solid var(--focus); outline-offset: 3px; }
	@media (forced-colors: active) {
		.track { border: 1px solid CanvasText; }
		.paint { background: Highlight; forced-color-adjust: none; }
		.thumb { background: ButtonText; }
		.now { border: 1px solid CanvasText; }
	}
</style>
