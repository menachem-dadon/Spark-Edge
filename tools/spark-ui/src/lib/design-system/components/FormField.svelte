<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		label: string;
		hint?: string;
		children: Snippet<[{ id: string; hintId: string | undefined }]>;
	}

	let { label, hint, children }: Props = $props();
	const uid = $props.id();
	const id = `${uid}-control`;
	const hintId = $derived(hint ? `${uid}-hint` : undefined);
</script>

<div class="fld">
	<label class="lbl" for={id}>{label}</label>
	{@render children({ id, hintId })}
	{#if hint}<div class="hint" id={hintId}>{hint}</div>{/if}
</div>

<style>
	.fld { display: grid; gap: 6px; }
	.lbl { font-size: 13px; font-weight: 600; }
	.hint { font-size: 12px; color: var(--text-2); line-height: 1.55; }
</style>
