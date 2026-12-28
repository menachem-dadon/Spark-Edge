<script lang="ts">
	import Icon from './Icon.svelte';

	// The back arrow at the start of the title of an inner page, such as the page of a model. It points to the start of
	// the line: to the left in English and to the right in Hebrew. Alt and the same arrow key follow it (+layout.svelte).
	interface Props {
		href: string;
		label: string;
	}

	let { href, label }: Props = $props();
</script>

<a class="back-link" {href} aria-label={label} data-tip={label} data-back><Icon name="back" flip /></a>

<style>
	.back-link { width: var(--h-m); height: var(--h-m); border-radius: var(--r-control); display: grid; place-items: center; flex: none; color: var(--text-2); text-decoration: none; transition: background var(--m-fast), color var(--m-fast); }
	.back-link:hover { background: var(--fill); color: var(--text); }
	.back-link :global(svg.i) { width: 20px; height: 20px; }
</style>
