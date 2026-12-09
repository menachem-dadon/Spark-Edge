<script lang="ts">
	import type { HTMLTextareaAttributes } from 'svelte/elements';

	interface Props extends Omit<HTMLTextareaAttributes, 'value'> {
		value?: string | null;
		mono?: boolean;
	}

	let { value = $bindable(''), mono = false, class: className, ...rest }: Props = $props();
</script>

<textarea bind:value class={['field', mono && 'mono', className]} {...rest}></textarea>

<style>
	.field { width: 100%; height: auto; min-height: 88px; padding: 10px 12px; line-height: 1.6; resize: vertical; border-radius: var(--r-control); border: 1px solid var(--control-border); background: var(--surface); transition: border-color var(--m-fast), box-shadow var(--m-fast); }
	.field:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
	.field::placeholder { color: var(--text-2); }
	.field:disabled { opacity: .55; cursor: not-allowed; }
	.field.mono { font-family: var(--font-mono); font-size: 13px; direction: ltr; text-align: start; }
</style>
