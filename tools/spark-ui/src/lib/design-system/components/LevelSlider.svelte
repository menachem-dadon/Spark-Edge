<script lang="ts" module>
	export interface LevelStop {
		value: string;
		label: string;
		// What the level means, under its name.
		hint?: string;
	}
</script>

<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { fly } from 'svelte/transition';
	import { useUiScope } from '$lib/state/ui-scope';
	import { FADE_MS, Mover, reducedMotion, springs } from '../motion';
	import IconButton from './IconButton.svelte';

	// A slider between named levels, from the lowest to the highest: the name of the level in the middle, what it means under it,
	// and a thick track with a point for every level. While it is dragged the thumb goes from point to point, so it has nowhere to
	// jump when it is let go. Only then the level is saved, and the thumb stays where it was put until the answer comes.
	interface Props {
		// The name for screen readers.
		label: string;
		stops: readonly LevelStop[];
		// Nothing to choose here: it is dim, keeps its place, and the names say why.
		disabled?: boolean;
		// The level it stands at. Without one, as for a model that does not think, there is no thumb, and the next two say why.
		value?: string;
		emptyLabel?: string;
		emptyHint?: string;
		// In a setting row: the level and what it means are one quiet line, as the words of the other settings.
		quiet?: boolean;
		resetLabel?: string;
		// True shows the arrow back to the default.
		canReset?: boolean;
		describedby?: string;
		// False when the level was not saved: the thumb goes back.
		onChange: (value: string) => void | Promise<boolean | void>;
		onReset?: () => void;
	}

	let { label, stops, disabled = false, value, emptyLabel = '', emptyHint = '', quiet = false, resetLabel = '', canReset = false, describedby, onChange, onReset }: Props = $props();
	const scope = useUiScope();
	const uid = $props.id();

	const THUMB = 32;
	const SHIFT = 16;
	const STAY = 0.06;
	const last = $derived(Math.max(1, stops.length - 1));

	// The level that the thumb was put on: while it is dragged, and after that until the answer of the save.
	let held = $state<number | null>(null);
	let dragging = $state(false);
	let saves = 0;
	const saved = $derived(stops.findIndex((stop) => stop.value === value));
	const at = $derived(held ?? saved);
	const name = $derived(stops[at]?.label ?? emptyLabel);
	const hint = $derived(stops[at]?.hint ?? (at < 0 ? emptyHint : ''));

	let width = $state(0);
	let track = $state<HTMLElement | null>(null);
	let input = $state<HTMLInputElement | null>(null);
	// Where the thumb is, from 0 at the lowest level to 1 at the highest. It can swing a little past its target.
	let place = $state(untrack(() => Math.max(0, at) / last));
	const mover = new Mover(untrack(() => place), (value) => (place = value), () => springs.thumb);
	// The two ends of the track are walls: a swing past them is small, so the thumb stays on the track.
	const WALL = 0.2;
	const drawn = $derived(place > 1 ? 1 + (place - 1) * WALL : place < 0 ? place * WALL : place);
	// The name slides the way the thumb moved: 1 is to a higher level.
	let way = $state(0);
	let before = untrack(() => at);

	// Also a level that was chosen somewhere else.
	$effect.pre(() => {
		const now = at;
		const count = last;
		untrack(() => {
			if (now !== before) way = now > before ? 1 : -1;
			before = now;
			if (now >= 0) mover.settle(now / count);
		});
	});
	onDestroy(() => mover.stop());

	function follow(event: PointerEvent) {
		if (!track) return;
		const box = track.getBoundingClientRect();
		const from = scope.dir === 'rtl' ? box.right - event.clientX : event.clientX - box.left;
		const exact = Math.min(1, Math.max(0, (from - THUMB / 2) / (box.width - THUMB))) * last;
		// It leaves a point a little after the middle, so a hand that is not steady there does not move it back and forth.
		if (held === null || Math.abs(exact - held) > 0.5 + STAY) held = Math.round(exact);
	}

	function press(event: PointerEvent) {
		if (event.button !== 0 || !track || disabled) return;
		event.preventDefault();
		dragging = true;
		track.setPointerCapture(event.pointerId);
		input?.focus({ preventScroll: true });
		follow(event);
	}

	function release(keep: boolean) {
		if (!dragging) return;
		dragging = false;
		if (keep && held !== null) void put(held);
		else held = null;
	}

	// The thumb stays there while it is saved. Then the saved level is the one that counts: the new one, or the old one after an error.
	async function put(level: number) {
		if (level === saved) {
			held = null;
			return;
		}
		held = level;
		const save = ++saves;
		try {
			await onChange(stops[level]!.value);
			await tick();
		} finally {
			if (save === saves && !dragging) held = null;
		}
	}

	function choose(level: number) {
		const next = Math.min(last, Math.max(0, level));
		if (next !== at) void put(next);
	}

	function key(event: KeyboardEvent) {
		const ahead = scope.dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight';
		const back = scope.dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
		const from = Math.max(0, at);
		const next = { [ahead]: from + 1, ArrowUp: from + 1, PageUp: from + 1, [back]: from - 1, ArrowDown: from - 1, PageDown: from - 1, Home: 0, End: last }[event.key];
		if (next === undefined || event.ctrlKey || event.altKey || event.metaKey) return;
		event.preventDefault();
		choose(next);
	}

	function reset() {
		onReset?.();
		input?.focus({ preventScroll: true });
	}

	export function focus() {
		input?.focus({ preventScroll: true });
	}

	const motion = (from: number) => (!way ? { duration: 0 } : reducedMotion() ? { x: 0, duration: FADE_MS } : { x: from * SHIFT * way * (scope.dir === 'rtl' ? -1 : 1), duration: 150 });
	const under = (index: number) => at >= 0 && Math.abs(index / last - place) * (width - THUMB) < THUMB / 2;
</script>

<div class={['level', disabled && 'disabled', dragging && 'drag', quiet && 'quiet']} data-level={stops[at]?.value ?? ''}>
	{#if quiet}
		<div class="line" aria-hidden="true"><b>{name}</b>{#if hint}<span>{hint}</span>{/if}</div>
	{:else}
		<div class="top">
			<div class="name" aria-hidden="true">
				{#key name}<bdi in:fly={motion(1)} out:fly={motion(-1)}>{name}</bdi>{/key}
			</div>
			{#if canReset}<IconButton size="sm" icon="undo" flip class="reset" label={resetLabel} onclick={reset} />{/if}
		</div>
		<div class="hint" aria-hidden="true">{hint}</div>
	{/if}
	<!-- The pointer moves the thumb here; the keyboard and screen readers use the input inside. -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="slide" bind:this={track} bind:clientWidth={width} style:--place={drawn} onpointerdown={press} onpointermove={(event) => dragging && follow(event)} onpointerup={() => release(true)} onpointercancel={() => release(false)}>
		<div class="track"></div>
		{#if at >= 0}<div class="mask"><div class="fill"><div class="paint"></div></div></div>{/if}
		{#each stops as stop, index (stop.value)}
			<i class={['dot', at >= 0 && index / last < place && 'on', under(index) && 'under']} style:--at={index / last}></i>
		{/each}
		{#if at >= 0}<div class="thumb"></div>{/if}
		<input
			bind:this={input}
			id="{uid}-input"
			type="range"
			{disabled}
			min="0"
			max={last}
			step="1"
			value={Math.max(0, at)}
			aria-label={label}
			aria-valuetext={hint ? `${name}, ${hint}` : name}
			aria-describedby={describedby}
			onkeydown={key}
			oninput={(event) => choose(Number(event.currentTarget.value))}
		/>
	</div>
</div>

<style>
	.level { text-align: center; }
	.top { position: relative; display: grid; align-items: center; min-height: 30px; padding-inline: 34px; }
	.name { position: relative; height: 26px; overflow: clip; overflow-clip-margin: 2px; font-family: var(--font-display); font-size: 18px; font-weight: 600; line-height: 26px; color: var(--accent); }
	.name > bdi { position: absolute; inset: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.top > :global(.reset) { position: absolute; inset-inline-end: 0; }
	.hint { min-height: 20px; font-size: 13px; line-height: 20px; color: var(--text-2); }
	.quiet { text-align: start; }
	.line { display: flex; align-items: baseline; gap: 8px; min-height: 20px; font-size: 13px; line-height: 20px; color: var(--text-2); white-space: nowrap; }
	.line > b { font-weight: 600; color: var(--text); }
	.line > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.quiet .slide { margin-top: 0; margin-bottom: -6px; }
	/* A drag along the track moves the thumb; one across it still scrolls the panel on a touch screen. */
	.slide { position: relative; height: 44px; margin-top: 6px; touch-action: pan-y; cursor: pointer; user-select: none; container-type: inline-size; --dir: 1; }
	.slide:dir(rtl) { --dir: -1; }
	.track, .mask { position: absolute; inset: 8px 0; border-radius: 999px; --corner: round; }
	.track { background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--border); }
	/* Only "translate" changes while the thumb moves, so a frame needs no layout and no paint. The colors belong to the track:
	   they stay in place while the round end of the fill moves over them, and a higher level shows more of them. */
	.mask, .fill { overflow: hidden; }
	.fill, .paint { position: absolute; inset: 0; will-change: translate; --left: calc((1 - var(--place)) * (100cqw - 32px) * var(--dir)); }
	.fill { border-radius: 999px; --corner: round; translate: calc(-1 * var(--left)) 0; }
	.paint { translate: var(--left) 0; background: linear-gradient(90deg, var(--action), var(--brand)); }
	.paint:dir(rtl) { background: linear-gradient(270deg, var(--action), var(--brand)); }
	.thumb { position: absolute; top: 6px; inset-inline-start: 0; translate: calc(var(--place) * (100cqw - 32px) * var(--dir)) 0; will-change: translate; width: 32px; height: 32px; border-radius: 50%; --corner: round; background: #fff; border: 1px solid rgba(15, 23, 42, .16); box-shadow: 0 1px 4px rgba(15, 23, 42, .28); transition: scale var(--m-fast) cubic-bezier(.3, 1.6, .5, 1); }
	.slide:hover .thumb { scale: 1.05; }
	.drag .thumb { scale: 1.12; }
	.dot { position: absolute; top: 20px; inset-inline-start: calc(14px + var(--at) * (100% - 32px)); width: 4px; height: 4px; border-radius: 50%; --corner: round; background: var(--text-2); opacity: .55; transition: background var(--m-fast), opacity var(--m-fast); }
	.dot.on { background: #fff; opacity: .8; }
	.dot.under { opacity: 0; }
	.disabled .name { color: var(--text-2); }
	.disabled .slide { cursor: default; opacity: .5; }
	input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; pointer-events: none; }
	.slide:has(input:focus-visible) .track { outline: 2px solid var(--focus); outline-offset: 3px; }
	@media (forced-colors: active) {
		.track { border: 1px solid CanvasText; }
		.paint { background: Highlight; forced-color-adjust: none; }
		.thumb { background: ButtonText; }
		.dot { background: CanvasText; }
	}
</style>
