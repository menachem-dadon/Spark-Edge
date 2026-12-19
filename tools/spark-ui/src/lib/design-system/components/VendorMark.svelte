<script lang="ts">
	import type { Vendor } from '$lib/features/models/vendors';
	import Icon from './Icon.svelte';

	interface Props {
		vendor: Vendor | undefined;
		image?: string;
		custom?: string;
	}

	let { vendor, image, custom }: Props = $props();
	let broken = $state<string[]>([]);
	const files = import.meta.glob<string>('../../assets/vendors/*.{svg,png,jpg}', { query: '?url', import: 'default', eager: true });
	const urls = new Map(Object.entries(files).map(([path, url]) => [path.split('/').pop()!.replace(/\.[^.]+$/, ''), url]));

	const logo = $derived(vendor?.icon ? urls.get(vendor.icon) : undefined);
	const source = $derived([custom, logo, image].find((url) => url && !broken.includes(url)));
</script>

{#if source && source === logo && vendor?.mono}
	<span class="vendor-mark mono" style:--mark="url({source})"></span>
{:else if source}
	{#key source}
		{@const url = source}
		<img class:maker={url !== logo} class="vendor-mark" src={url} alt="" draggable="false" onerror={() => (broken = [...broken, url])} />
	{/key}
{:else}
	<span class="vendor-mark generic"><Icon name="model" /></span>
{/if}

<style>
	.vendor-mark { width: 78%; height: 78%; display: block; flex: none; }
	img.vendor-mark { object-fit: contain; }
	.mono { background: currentColor; mask: var(--mark) center / contain no-repeat; }
	.generic { display: grid; place-items: center; }
	.generic :global(svg.i) { width: 70%; height: 70%; }
</style>
