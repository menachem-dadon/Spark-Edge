<script lang="ts">
	import { onDestroy, type Snippet } from 'svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Range from '$lib/design-system/components/Range.svelte';
	import { Mover, overshoot, settleTime, springDefaults, springs, tuneSpring, type SpringName } from '$lib/design-system/motion';
	import { formatNumber } from '$lib/format';
	import { useI18n } from '$lib/state/ui-scope';

	// One spring to feel and to tune: a ball that a hand drags and throws, and the two numbers that make the spring.
	interface Props {
		name: SpringName;
		title: string;
		description: string;
		maxStiffness?: number;
		children?: Snippet;
	}

	let { name, title, description, maxStiffness = 1000, children }: Props = $props();
	const i18n = useI18n();
	const uid = $props.id();

	// svelte-ignore state_referenced_locally
	let stiffness = $state(springs[name].stiffness);
	// svelte-ignore state_referenced_locally
	let damping = $state(springs[name].damping);
	const now = $derived({ stiffness, damping });
	$effect(() => tuneSpring(name, now));
	const original = $derived(springDefaults[name]);
	const changed = $derived(stiffness !== original.stiffness || damping !== original.damping);

	// The ball is at 0 or at 1 when it rests.
	let place = $state(0);
	let side = 0;
	const mover = new Mover(0, (value) => (place = value), () => now);
	onDestroy(() => mover.stop());

	const BALL = 32;
	let lane = $state<HTMLElement | null>(null);
	let dragging = $state(false);

	function follow(event: PointerEvent) {
		if (!lane) return;
		const box = lane.getBoundingClientRect();
		const from = getComputedStyle(lane).direction === 'rtl' ? box.right - event.clientX : event.clientX - box.left;
		mover.follow(Math.min(1, Math.max(0, (from - BALL / 2) / (box.width - BALL))));
	}

	function press(event: PointerEvent) {
		if (event.button !== 0 || !lane) return;
		event.preventDefault();
		dragging = true;
		lane.setPointerCapture(event.pointerId);
		follow(event);
	}

	// A throw goes to the side it flies to, and a ball that is let go at rest goes to the closer side.
	function release() {
		if (!dragging) return;
		dragging = false;
		side = mover.value + mover.velocity * 0.1 > 0.5 ? 1 : 0;
		mover.settle(side);
	}

	function play() {
		side = side ? 0 : 1;
		mover.settle(side);
	}

	function reset() {
		({ stiffness, damping } = original);
	}
</script>

<div class="card spring" data-spring={name} role="group" aria-labelledby="{uid}-title">
	<div class="head">
		<h3 id="{uid}-title">{title}</h3>
		<IconButton size="sm" icon="undo" flip label={i18n.t('gallery.springReset')} title={i18n.t('gallery.springReset')} disabled={!changed} onclick={reset} />
		<Button size="sm" icon="play" onclick={play}>{i18n.t('gallery.springPlay')}</Button>
	</div>
	<p>{description}</p>
	<!-- The ball is for the pointer. The button above does the same way with the keyboard. -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class={['lane', dragging && 'drag']} bind:this={lane} style:--place={place} onpointerdown={press} onpointermove={(event) => dragging && follow(event)} onpointerup={release} onpointercancel={release}><i></i></div>
	<Range label={i18n.t('gallery.springStiffness')} min={40} max={maxStiffness} step={1} bind:value={stiffness} />
	<Range label={i18n.t('gallery.springDamping')} min={4} max={80} step={0.5} format={(value) => formatNumber(i18n.locale, value, 2)} bind:value={damping} />
	<p class="numbers" data-result>{i18n.t('gallery.springResult', { time: formatNumber(i18n.locale, settleTime(now), 2, 2), over: formatNumber(i18n.locale, overshoot(now) * 100) })}</p>
	{@render children?.()}
</div>

<style>
	.spring { display: grid; gap: 12px; align-content: start; }
	.head { display: flex; align-items: center; gap: 6px; }
	.head h3 { flex: 1; margin: 0; }
	p { margin: 0; font-size: 12.5px; line-height: 1.55; color: var(--text-2); }
	.numbers { font-variant-numeric: tabular-nums; color: var(--text); }
	/* Room at both ends for the swing. */
	.lane { container-type: inline-size; height: 44px; margin-inline: 14px; border-radius: 999px; background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--border); touch-action: pan-y; cursor: grab; user-select: none; --dir: 1; }
	.lane:dir(rtl) { --dir: -1; }
	.lane.drag { cursor: grabbing; }
	i { display: block; width: 32px; height: 32px; translate: calc(var(--place) * (100cqw - 32px) * var(--dir)) 6px; will-change: translate; border-radius: 50%; background: linear-gradient(135deg, var(--spark-a), var(--spark-b)); box-shadow: var(--shadow-sm); }
</style>
