<script lang="ts" generics="T extends string">
	import type { HTMLSelectAttributes } from 'svelte/elements';
	import type { SelectOption } from '../types';

	interface Props extends Omit<HTMLSelectAttributes, 'value' | 'onchange'> {
		options: readonly SelectOption<T>[];
		value: T;
		// Fill the width of the parent, for example in a sheet.
		block?: boolean;
		onchange?: (value: T) => void;
	}

	let { options, value = $bindable(), block = false, onchange, class: className, ...rest }: Props = $props();
</script>

<span class={['select', block && 'block', className]}>
	<select class="field" bind:value onchange={() => onchange?.(value)} {...rest}>
		{#each options as option (option.value)}
			<option value={option.value}>{option.label}</option>
		{/each}
	</select>
	<svg class="chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" /></svg>
</span>

<style>
	.select { position: relative; display: inline-flex; }
	.field { appearance: none; height: 38px; width: auto; min-width: 180px; border-radius: var(--r-control); border: 1px solid var(--control-border); background: var(--surface); padding-inline: 12px 34px; cursor: pointer; transition: border-color var(--m-fast), box-shadow var(--m-fast); }
	.field:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
	.field:disabled { opacity: .55; cursor: not-allowed; }
	.block, .block .field { width: 100%; }
	/* The chevron color is fixed in both themes, as in the approved design. */
	.chev { position: absolute; inset-inline-end: 10px; top: 50%; translate: 0 -50%; width: 16px; height: 16px; fill: none; stroke: #7C8594; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
</style>
