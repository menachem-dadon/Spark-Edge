<script lang="ts">
	import type { IconName } from '../icons';
	import Icon from './Icon.svelte';

	// Texts that take turns in one place, such as "load", "stop" and "unload" on a button. The place is as wide as the longest of
	// them, so nothing moves when they change. On a button each text comes with its icon, and the two stand together in the middle.
	interface Props {
		texts: readonly string[];
		icons?: readonly IconName[];
		shown: number;
	}

	let { texts, icons = [], shown }: Props = $props();
</script>

<span class={['one-of', icons.length > 0 && 'middle']}>{#each texts as text, index (index)}<span class={[index !== shown && 'off']}>{#if icons[index]}<Icon name={icons[index]} />{/if}{text}</span>{/each}</span>

<style>
	.one-of { display: inline-grid; }
	.one-of > span { grid-area: 1 / 1; }
	.middle > span { display: flex; align-items: center; justify-content: center; gap: inherit; }
	.middle { gap: inherit; }
	.off { visibility: hidden; }
</style>
