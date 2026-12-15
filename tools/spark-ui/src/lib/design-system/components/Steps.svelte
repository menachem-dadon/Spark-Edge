<script lang="ts">
	interface Props {
		// The names of the steps, and the one that is open (from 0).
		steps: readonly string[];
		current: number;
		label: string;
	}

	let { steps, current, label }: Props = $props();
</script>

<ol class="wsteps" aria-label={label}>
	{#each steps as step, index (index)}<li class={[index < current && 'done', index === current && 'now']} aria-current={index === current ? 'step' : undefined}>{step}</li>{/each}
</ol>

<style>
	.wsteps { display: flex; gap: 6px; list-style: none; margin: 0; padding: 0; }
	.wsteps li { flex: 1; display: grid; gap: 6px; font-size: 12px; color: var(--text-2); }
	.wsteps li::before { content: ""; height: 3px; border-radius: 3px; background: var(--surface-3); }
	.wsteps li.done::before, .wsteps li.now::before { background: var(--accent); }
	.wsteps li.now { color: var(--text); font-weight: 600; }
</style>
