<script lang="ts">
	import { useI18n } from '$lib/state/ui-scope';
	import { FADE_MS, Mover, OUT_MS, reducedMotion, settleTime, springAt, springs } from '../motion';
	import type { Toaster } from '../toast.svelte';
	import Icon from './Icon.svelte';
	import LinkButton from './LinkButton.svelte';

	interface Props {
		toaster: Toaster;
	}

	let { toaster }: Props = $props();
	const i18n = useI18n();

	// A hand can throw a notice away to a side. A press that hardly moves is not a throw.
	const HOLD_PX = 4;
	// It leaves when it is this part of its width away, or this fast, in pixels a second.
	const FAR = 0.35;
	const FAST = 600;
	// Where a thrown notice was, and how fast.
	let thrown: { id: number; x: number; speed: number } | null = null;

	function drop(_node: Element) {
		if (reducedMotion()) return { duration: FADE_MS, css: (t: number) => `opacity: ${t}` };
		const time = settleTime(springs.lively);
		return { duration: time * 1000, css: (t: number) => `opacity: ${Math.min(1, t * 5)}; translate: 0 ${(t >= 1 ? 0 : springAt(springs.lively, -22, 0, t * time).offset).toFixed(2)}px` };
	}

	function leave(_node: Element, { id }: { id: number }) {
		if (reducedMotion()) return { duration: FADE_MS, css: (t: number) => `opacity: ${t}` };
		const from = thrown?.id === id ? thrown : null;
		return { duration: OUT_MS, css: (t: number, u: number) => `opacity: ${t}; translate: ${from ? `${(from.x + (from.speed * u * OUT_MS) / 1000).toFixed(1)}px 0` : `0 ${(-14 * u * u).toFixed(2)}px`}` };
	}

	function throwable(node: HTMLElement) {
		let start: { x: number; pointer: number } | null = null;
		let holds = false;
		const id = Number(node.dataset.toast);
		const mover = new Mover(0, (x) => (node.style.translate = x ? `${x.toFixed(1)}px 0` : ''), () => springs.lively, 0.3);
		const down = (event: PointerEvent) => {
			if (event.button || (event.target as Element).closest('button, a')) return;
			start = { x: event.clientX - mover.value, pointer: event.pointerId };
		};
		const move = (event: PointerEvent) => {
			if (!start || event.pointerId !== start.pointer) return;
			const x = event.clientX - start.x;
			if (!holds) {
				if (Math.abs(x) < HOLD_PX) return;
				holds = true;
				node.setPointerCapture(event.pointerId);
			}
			mover.follow(x);
		};
		const up = (event: PointerEvent) => {
			if (!start || event.pointerId !== start.pointer) return;
			start = null;
			if (!holds) return;
			holds = false;
			const { value: x, velocity } = mover;
			const goes = event.type === 'pointerup' && (Math.abs(x) > node.offsetWidth * FAR || (Math.abs(velocity) > FAST && Math.sign(velocity) === Math.sign(x)));
			if (!goes || toaster.current?.id !== id) return mover.settle(0);
			mover.stop();
			thrown = { id, x, speed: Math.sign(x) * Math.max(FAST * 1.5, Math.abs(velocity)) };
			toaster.dismiss();
		};
		node.addEventListener('pointerdown', down);
		node.addEventListener('pointermove', move);
		node.addEventListener('pointerup', up);
		node.addEventListener('pointercancel', up);
		return () => mover.stop();
	}

	// The old notice is on its way out: a screen reader hears only the new one.
	function quiet(event: Event) {
		const node = event.currentTarget as HTMLElement;
		node.inert = true;
		node.setAttribute('aria-hidden', 'true');
	}
</script>

<!-- The region stays in the page so screen readers announce each new toast. Pointer and focus events reach it from the toast. -->
<div class="toast-region" role="status" aria-live="polite" aria-atomic="true" onpointerenter={() => toaster.pause()} onpointerleave={() => toaster.resume()} onfocusin={() => toaster.pause()} onfocusout={() => toaster.resume()}>
	{#each toaster.current ? [toaster.current] : [] as item (item.id)}
		<div class={['toast', item.tone === 'error' && 'error']} data-toast={item.id} in:drop|global out:leave|global={item} onoutrostart={quiet} {@attach throwable}>
			<Icon name={item.tone === 'error' ? 'alert' : 'check'} /><span>{item.text}</span>
			{#if item.undo}<LinkButton onclick={() => toaster.undo()}>{i18n.t('common.undo')}</LinkButton>{/if}
			{#if item.action}<LinkButton onclick={() => toaster.act()}>{item.action.label}</LinkButton>{/if}
		</div>
	{/each}
</div>
<div class="sr-only" role="status" data-said>{#key toaster.said.id}<span>{toaster.said.text}</span>{/key}</div>

<style>
	/* Under the head of the screen, so it does not cover the message box or the buttons of the head. Above every dialog,
	   menu and the wizard, which turn off the clicks of the page: a message under them would never be seen. */
	.toast { position: fixed; top: calc(var(--title-h) + 62px); inset-inline: 0; margin-inline: auto; width: max-content; max-width: calc(100% - 32px); z-index: 95; pointer-events: auto; touch-action: pan-y; user-select: none; display: flex; align-items: center; gap: 10px; padding-block: 10px; padding-inline: 14px 16px; border-radius: var(--r-m); background: var(--float); color: var(--text); border: 1px solid transparent; box-shadow: var(--float-shadow); font-size: 14px; }
	.toast > :global(svg.i) { color: var(--success); }
	.toast.error > :global(svg.i) { color: var(--danger); }
</style>
