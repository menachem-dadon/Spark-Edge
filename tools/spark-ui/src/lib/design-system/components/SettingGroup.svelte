<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Level } from '$lib/state/preferences.svelte';
	import type { IconName } from '../icons';
	import Icon from './Icon.svelte';
	import LevelBadge from './LevelBadge.svelte';
	import LevelGate from './LevelGate.svelte';

	interface Props {
		title: string;
		icon?: IconName;
		// The lowest detail level that shows the whole group. Advanced and developer groups get a tag.
		min?: Level;
		// Content at the end of the title line, for example a "reset" link.
		end?: Snippet;
		children: Snippet;
	}

	let { title, icon, min = 'basic', end, children }: Props = $props();
	const uid = $props.id();
</script>

<LevelGate {min}>
	<section aria-labelledby="{uid}-title">
		<h3 class="sgroup-title" id="{uid}-title">
			{#if icon}<Icon name={icon} />{/if}{title}{#if min !== 'basic'}<LevelBadge level={min} />{/if}{#if end}<span class="end">{@render end()}</span>{/if}
		</h3>
		<div class="sgroup">{@render children()}</div>
	</section>
</LevelGate>

<style>
	.sgroup-title { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 600; margin: 24px 2px 10px; }
	.sgroup-title .end { margin-inline-start: auto; font-weight: 400; }
	.sgroup { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-card); overflow: hidden; }
</style>
