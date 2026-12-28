<script lang="ts" module>
	// Which groups of the panels are open in this browser, by their names.
	const STORAGE_KEY = 'spark-ui.panel-groups';

	function stored(): Record<string, unknown> {
		try {
			const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
			return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
		} catch {
			return {};
		}
	}
</script>

<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';

	// A group of settings that folds, and opens the next time as it was left.
	interface Props {
		id: string;
		title: string;
		// Before the user touched it.
		start?: boolean;
		// Next to the title of a closed group, for example how many settings in it changed.
		note?: string;
		children: Snippet;
	}

	let { id, title, start = true, note = '', children }: Props = $props();
	let open = $state(untrack(() => (typeof stored()[id] === 'boolean' ? (stored()[id] as boolean) : start)));

	// It reads the element: this may run before the toggle reaches "open".
	function keep(event: Event) {
		const now = (event.currentTarget as HTMLDetailsElement).open;
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...stored(), [id]: now }));
		} catch {
			// Without storage the group opens as at first.
		}
	}
</script>

<details class="insp-section" data-group={id} bind:open ontoggle={keep}>
	<summary class="insp-label"><h3>{title}</h3>{#if note && !open}<span class="note">{note}</span>{/if}<Icon name="down" /></summary>
	<div class="body">{@render children()}</div>
</details>

<style>
	.insp-section { padding: 14px 0; border-bottom: 1px solid var(--line-soft); }
	.insp-section:last-child { border-bottom: 0; }
	.insp-label { display: flex; align-items: center; gap: 8px; min-height: 24px; font-size: 12px; font-weight: 600; color: var(--text-2); list-style: none; cursor: pointer; }
	.insp-label::-webkit-details-marker { display: none; }
	.insp-label:hover { color: var(--text); }
	h3 { flex: 1; margin: 0; font: inherit; }
	.note { font-weight: 500; color: var(--accent); }
	.insp-label :global(svg.i) { width: 14px; height: 14px; transition: rotate var(--m-fast) var(--ease); }
	.insp-section[open] > .insp-label :global(svg.i) { rotate: 180deg; }
	.body { display: grid; gap: 14px; padding-top: 10px; }
</style>
