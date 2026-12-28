<script lang="ts" generics="T extends string">
	import type { HTMLButtonAttributes, HTMLSelectAttributes } from 'svelte/elements';
	import { foundations } from '../tokens';
	import type { SelectOption } from '../types';
	import PickList from './PickList.svelte';

	// One choice out of a few. The list that opens is the one of the browser with our look (a customizable select), so the keyboard
	// and the screen reader know it. A list that is too long to read through opens with a search instead (PickList.svelte).
	interface Props extends Omit<HTMLSelectAttributes, 'value' | 'onchange'> {
		options: readonly SelectOption<T>[];
		value: T;
		// Fill the width of the parent, for example in a form.
		block?: boolean;
		onchange?: (value: T) => void;
	}

	let { options, value = $bindable(), block = false, onchange, class: className, ...rest }: Props = $props();

	const LONG = 10;
	const long = $derived(options.length > LONG);
	// The field is as wide as its longest option, so another choice does not move what stands beside it.
	const sizes = $derived(block ? undefined : options.map((option) => option.label).join('\n'));
	const label = $derived(options.find((option) => option.value === value)?.label ?? '');

	// The list opens under the field, or over it when there is no room, and grows from there.
	const ROW = 34;
	let above = $state(false);
	function aim(event: Event) {
		const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
		const height = Math.min(320, options.length * ROW + 20);
		above = box.bottom + height > innerHeight && box.top - parseInt(foundations.titleH, 10) > innerHeight - box.bottom;
	}
</script>

<span class={['select', block && 'block', className]} data-sizes={sizes}>
	{#if long}
		<PickList {options} bind:value {onchange} label={rest['aria-label'] ?? undefined}>
			{#snippet field(props)}<button {...rest as HTMLButtonAttributes} {...props} id={rest.id ?? (props.id as string)} class="field">{label}</button>{/snippet}
		</PickList>
	{:else}
		<select class="field" bind:value onchange={() => onchange?.(value)} data-above={above || undefined} onpointerdown={aim} onkeydown={aim} {...rest}>
			{#each options as option (option.value)}
				<option value={option.value} data-hint={option.hint}>{option.label}</option>
			{/each}
		</select>
	{/if}
	<svg class="chev" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6" /></svg>
</span>

<style>
	.select { position: relative; display: inline-grid; grid-template-columns: minmax(0, auto); }
	.select::after { content: attr(data-sizes); height: 0; padding-inline: 13px 35px; overflow: hidden; white-space: pre; visibility: hidden; }
	/* Its open list is in base.css: the browser draws it over the page, not inside this part. */
	.field { appearance: base-select; display: block; align-content: center; height: var(--h-l); min-height: 0; width: 100%; min-width: 180px; border-radius: var(--r-control); border: 1px solid var(--control-border); background: var(--surface); padding-block: 0; padding-inline: 12px 34px; font-weight: inherit; line-height: normal; text-align: start; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; cursor: pointer; transition: border-color var(--m-fast), box-shadow var(--m-fast); }
	.field::picker-icon { display: none; }
	.field:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
	.field:disabled { opacity: .55; cursor: not-allowed; }
	.block, .block .field { width: 100%; }
	/* The chevron color is fixed in both themes, as in the approved design. */
	.chev { position: absolute; inset-inline-end: 10px; top: 50%; translate: 0 -50%; width: 16px; height: 16px; fill: none; stroke: #7C8594; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
</style>
