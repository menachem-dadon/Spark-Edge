<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';

	interface Props extends Omit<HTMLInputAttributes, 'type' | 'checked' | 'role'> {
		checked?: boolean;
		// For a line of a card, where the full switch is too tall.
		small?: boolean;
		onchange?: (event: Event & { currentTarget: HTMLInputElement }) => void;
	}

	let { checked = $bindable(false), small = false, class: className, ...rest }: Props = $props();

	// How far the thumb goes, and how far a pointer goes before a press is a drag.
	const way = $derived(small ? 16 : 20);
	const SLACK = 3;
	let input: HTMLInputElement;
	let start: { x: number; from: number } | null = null;
	// Where the hand holds the thumb, from 0 (off) to 1 (on). Null: nobody drags it.
	let held = $state<number | null>(null);
	// The click that ends a drag is not a press of its own.
	let dragged = false;

	function down(event: PointerEvent) {
		dragged = false;
		start = event.button === 0 && !input.disabled ? { x: event.clientX, from: input.checked ? 1 : 0 } : null;
	}

	function move(event: PointerEvent & { currentTarget: HTMLElement }) {
		if (!start) return;
		const by = (event.clientX - start.x) * (getComputedStyle(input).direction === 'rtl' ? -1 : 1);
		if (held === null) {
			if (Math.abs(by) < SLACK) return;
			dragged = true;
			event.currentTarget.setPointerCapture(event.pointerId);
		}
		held = Math.min(1, Math.max(0, start.from + by / way));
	}

	function up(keep: boolean) {
		const place = held;
		start = held = null;
		if (keep && place !== null && place > 0.5 !== input.checked) input.click();
		// The browser sends its click right after this, if at all.
		setTimeout(() => (dragged = false));
	}

	function click(event: MouseEvent) {
		// The browser made this click from the drag. The one of up() is not trusted, and passes.
		if (!dragged || !event.isTrusted) return;
		dragged = false;
		event.preventDefault();
		event.stopPropagation();
	}
</script>

<!-- The keyboard and screen readers use the input: the label only adds the drag. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
<label class={['switch', small && 'small', held !== null && 'held', className]} onpointerdown={down} onpointermove={move} onpointerup={() => up(true)} onpointercancel={() => up(false)} onclickcapture={click}>
	<input bind:this={input} type="checkbox" role="switch" bind:checked {...rest} />
	<span class="track" aria-hidden="true"><span class="thumb" style:--at={held}></span></span>
</label>

<style>
	.switch { position: relative; display: inline-flex; width: 48px; height: 28px; flex: none; touch-action: pan-y; }
	.switch input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: pointer; z-index: 1; }
	.track { position: relative; width: 48px; height: 28px; border-radius: 999px; --corner: round; border: 1px solid var(--control-border); background: var(--surface-2); transition: background var(--m-fast) var(--ease), border-color var(--m-fast); }
	/* The thumb gets longer under a press, toward the middle, so it says where it can go. */
	.thumb { --dir: 1; --long: 0px; position: absolute; top: 3px; inset-inline-start: 3px; width: calc(20px + var(--long)); height: 20px; border-radius: 999px; --corner: round; background: var(--text-2); translate: calc(var(--at, 0) * (20px - var(--long)) * var(--dir)) 0; transition: translate var(--m-snappy) var(--spring-snappy), width var(--m-fast) var(--ease), background var(--m-fast); }
	.thumb:dir(rtl) { --dir: -1; }
	.switch input:checked + .track { background: var(--strong); border-color: var(--strong); }
	.switch input:checked + .track .thumb { background: var(--on-strong); --at: 1; }
	.switch input:enabled:active + .track .thumb, .switch.held .thumb { --long: 4px; }
	.small, .small .track { width: 36px; height: 20px; }
	.small .thumb { top: 2px; inset-inline-start: 2px; width: calc(14px + var(--long)); height: 14px; translate: calc(var(--at, 0) * (16px - var(--long)) * var(--dir)) 0; }
	.held .thumb { transition: width var(--m-fast) var(--ease), background var(--m-fast); }
	.switch input:focus-visible + .track { outline: 2px solid var(--focus); outline-offset: 2px; }
	.switch input:disabled { cursor: default; }
	.switch input:disabled + .track { opacity: .5; }
</style>
