<script lang="ts" generics="T extends string">
	import { untrack, type Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import { slidingMark } from '$lib/design-system/mark.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	// The tabs at the top of a screen. Each one is a link with its own address, so "back" and a saved address work.
	interface Props {
		// The area, such as "agents". The panel has the id "<area>-panel".
		area: string;
		tabs: readonly { id: T; href: string; label: string; count?: number }[];
		current: T;
		label: string;
		// What stands at the end of the row.
		end?: Snippet;
	}

	let { area, tabs, current, label, end }: Props = $props();
	const i18n = useI18n();
	let box = $state<HTMLElement | null>(null);
	// The models and discover are two screens with the same tabs.
	slidingMark(() => box, () => current, '[aria-selected="true"]', { key: untrack(() => area) });

	// Arrow keys move between the tabs, as in a tab list.
	function keydown(event: KeyboardEvent) {
		const keys = i18n.dir === 'rtl' ? { ArrowLeft: 1, ArrowRight: -1 } : { ArrowLeft: -1, ArrowRight: 1 };
		const step = keys[event.key as keyof typeof keys];
		if (!step) return;
		event.preventDefault();
		const index = tabs.findIndex((item) => item.id === current);
		const next = tabs[(index + step + tabs.length) % tabs.length];
		if (next) void goto(next.href).then(() => document.getElementById(`${area}-tab-${next.id}`)?.focus());
	}
</script>

<div class="tabs-row">
	<!-- svelte-ignore a11y_interactive_supports_focus -->
	<div class="seg-tabs" role="tablist" aria-label={label} tabindex="-1" onkeydown={keydown} bind:this={box}>
		{#each tabs as item (item.id)}
			<a id="{area}-tab-{item.id}" role="tab" href={item.href} aria-selected={item.id === current} aria-controls="{area}-panel" tabindex={item.id === current ? 0 : -1}>
				{item.label}{#if item.count}<span class="count">{item.count}</span>{/if}
			</a>
		{/each}
	</div>
	{@render end?.()}
</div>
