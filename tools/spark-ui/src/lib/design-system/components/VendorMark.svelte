<script lang="ts">
	import type { Vendor } from '$lib/features/models/vendors';
	import Icon from './Icon.svelte';

	interface Props {
		vendor: Vendor | undefined;
		// On the lit tile of a loaded model the logo is white.
		live?: boolean;
		// The image of a maker with no logo here, that a download saved (an address of the manager).
		image?: string;
	}

	let { vendor, live = false, image }: Props = $props();
	// An image that does not load gives the generic icon.
	let broken = $state<string | undefined>();

	// The logo files become files of the bundle, served by the manager like the rest of the UI.
	const files = import.meta.glob<string>('../../assets/vendors/*.svg', { query: '?url', import: 'default', eager: true });
	const urls = new Map(Object.entries(files).map(([path, url]) => [path.split('/').pop()!.replace(/\.svg$/, ''), url]));

	const url = $derived(vendor?.icon ? urls.get(vendor.icon) : undefined);
</script>

{#if url && (vendor?.mono || live)}
	<span class="vendor-mark mono" style:--mark="url({url})"></span>
{:else if url}
	<img class="vendor-mark" src={url} alt="" draggable="false" />
{:else if image && broken !== image}
	<img class="vendor-mark maker" src={image} alt="" draggable="false" onerror={() => (broken = image)} />
{:else}
	<span class="vendor-mark generic"><Icon name="model" /></span>
{/if}

<style>
	.vendor-mark { width: 50%; height: 50%; display: block; flex: none; }
	img.vendor-mark { object-fit: contain; }
	img.maker { border-radius: 4px; }
	/* A logo in one color is a mask, so it takes the color of the text and works in both themes. */
	.mono { background: currentColor; mask: var(--mark) center / contain no-repeat; -webkit-mask: var(--mark) center / contain no-repeat; }
	.generic { display: grid; place-items: center; }
	.generic :global(svg.i) { width: 100%; height: 100%; }
</style>
