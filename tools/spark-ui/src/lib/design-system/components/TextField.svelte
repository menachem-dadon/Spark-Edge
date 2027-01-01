<script lang="ts">
	import type { ClassValue, HTMLInputAttributes } from 'svelte/elements';
	import Icon from './Icon.svelte';

	interface Props extends Omit<HTMLInputAttributes, 'value'> {
		value?: string | number | null;
		// "mono" is for paths and code (always left to right). "num" is a short number box.
		variant?: 'text' | 'mono' | 'num';
		// Adds the search icon at the start of the field.
		search?: boolean;
		// What the value means, such as "All layers" for 0. It stands after the value while nobody writes in the field.
		says?: string;
		// What the number counts, such as GB. It stands inside the box after the number, and cannot be edited.
		unit?: string;
		ref?: HTMLInputElement | null;
	}

	let { value = $bindable(''), variant = 'text', search = false, says, unit, ref = $bindable(null), dir, class: className, ...rest }: Props = $props();
	const uid = $props.id();
	// An empty field has the direction of the screen, so its example reads well. With "auto" it would be left to right.
	const direction = $derived(dir === 'auto' && !value ? undefined : dir);
	let inUse = $state(false);
	const said = $derived(says && !inUse && value !== '' ? `\u200e${value} · ${says}` : undefined);
	// Words in the box, such as "Automatic", have no unit.
	const counted = $derived(unit && !said && value !== '' && value !== null);

	// A press beside the number goes to the number.
	function press(event: MouseEvent) {
		if (event.target === ref || ref?.disabled) return;
		event.preventDefault();
		ref?.focus();
	}
</script>

{#if search}
	<label class="search">
		<Icon name="search" />
		<input bind:this={ref} bind:value class={['field', className]} dir={direction} {...rest} />
	</label>
{:else if unit}
	<!-- The percent sign is a part of its number, so the two are written as one number is. -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<span class={['field', 'num', 'with-unit', unit === '%' && 'percent', className]} onmousedown={press}>
		{@render box(said ? 'said' : '')}
		{#if counted}<span class="unit" id="{uid}-unit">{unit}</span>{/if}
	</span>
{:else}
	{@render box(['field', said && 'said', variant === 'mono' && 'mono', variant === 'num' && 'num', className])}
{/if}

{#snippet box(classes: ClassValue)}
	<input bind:this={ref} bind:value={() => said ?? value, (next) => (value = next)} onfocusin={() => (inUse = true)} onfocusout={() => (inUse = false)} class={classes} dir={direction} {...rest} aria-describedby={[rest['aria-describedby'], counted && `${uid}-unit`].filter(Boolean).join(' ') || undefined} />
{/snippet}

<style>
	.field { height: var(--h-l); width: 100%; border-radius: var(--r-control); border: 1px solid var(--control-border); background: var(--surface); padding-inline: 12px; transition: border-color var(--m-fast), box-shadow var(--m-fast); }
	.field:is(:focus, :focus-within) { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
	.field::placeholder { color: var(--text-2); }
	.field:is(:disabled, :has(> :disabled)) { opacity: .55; cursor: not-allowed; }
	.field.mono { font-family: var(--font-mono); font-size: 13px; direction: ltr; text-align: start; }
	.num { width: 96px; direction: ltr; text-align: center; }
	.field.said { direction: inherit; }
	/* The number is as wide as its text, so the unit always stands right after it, and the two are in the middle of the box. */
	.with-unit { display: inline-flex; align-items: center; justify-content: center; gap: 5px; padding-block: 1px; cursor: text; }
	.num.with-unit:not(.wide, .says) { width: 112px; }
	.num.with-unit:not(.percent) { direction: inherit; }
	.with-unit > input { field-sizing: content; flex: 0 1 auto; min-width: 1ch; max-width: 100%; height: 100%; padding: 0; border: 0; outline: none; background: none; color: inherit; direction: ltr; cursor: inherit; }
	.with-unit > input:is(.said, :placeholder-shown) { direction: inherit; }
	.with-unit > input::placeholder { color: var(--text-2); }
	.unit { flex: none; font-size: 13px; color: var(--text-2); user-select: none; }
	.search { position: relative; display: block; }
	.search > :global(svg.i) { position: absolute; inset-inline-start: 11px; top: 50%; translate: 0 -50%; color: var(--text-2); width: 16px; height: 16px; pointer-events: none; }
	.search .field { padding-inline-start: 34px; }
</style>
