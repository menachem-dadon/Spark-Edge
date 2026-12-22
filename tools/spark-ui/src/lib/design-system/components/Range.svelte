<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';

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

	let { value = $bindable(), label, min, max, step = 1, unit = '', unlimitedAt, unlimitedLabel, format, output = true, id, class: className, ...rest }: Props = $props();
	const uid = $props.id();
	const inputId = $derived(id ?? `${uid}-range`);

	const percent = $derived(((value - min) / (max - min)) * 100);
	const shown = $derived(unlimitedAt !== undefined && value >= unlimitedAt && unlimitedLabel ? unlimitedLabel : (format ? format(value) : String(value)) + unit);
</script>

<div class={['range-wrap', className]}>
	{#if output}<div class="range-row">{#if label}<label for={inputId}>{label}</label>{:else}<span></span>{/if}<output for={inputId}>{shown}</output></div>{/if}
	<input class="range" id={inputId} type="range" {min} {max} {step} bind:value style:--p="{percent}%" aria-valuetext={shown} {...rest} />
</div>

<style>
	.range-row { display: flex; justify-content: space-between; align-items: baseline; font-size: 13px; margin-bottom: 8px; }
	.range-row output { font-variant-numeric: tabular-nums; color: var(--text-2); font-size: 12.5px; }
	.range { -webkit-appearance: none; appearance: none; width: 100%; height: 24px; margin: 0; background: transparent; cursor: pointer; }
	.range::-webkit-slider-runnable-track { height: 4px; border-radius: 999px; background: linear-gradient(to right, var(--accent) var(--p, 50%), var(--control-border) var(--p, 50%)); }
	.range:dir(rtl)::-webkit-slider-runnable-track { background: linear-gradient(to left, var(--accent) var(--p, 50%), var(--control-border) var(--p, 50%)); }
	.range::-webkit-slider-thumb { -webkit-appearance: none; width: 20px; height: 20px; margin-top: -8px; border-radius: 50%; background: radial-gradient(circle, var(--accent) 0 5px, var(--surface) 5.5px); border: 1px solid var(--border); box-shadow: 0 1px 3px rgba(0, 0, 0, .22); transition: transform var(--m-fast) var(--ease); }
	.range:hover::-webkit-slider-thumb { transform: scale(1.15); }
	.range:active::-webkit-slider-thumb { transform: scale(.95); }
	.range::-moz-range-track { height: 4px; border-radius: 999px; background: var(--control-border); }
	.range::-moz-range-progress { height: 4px; border-radius: 999px; background: var(--accent); }
	.range::-moz-range-thumb { width: 18px; height: 18px; border-radius: 50%; background: radial-gradient(circle, var(--accent) 0 5px, var(--surface) 5.5px); border: 1px solid var(--border); }
	.range:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 6px; }
</style>
