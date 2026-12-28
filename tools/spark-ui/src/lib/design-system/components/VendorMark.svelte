<script lang="ts">
	import { endings, folder } from 'virtual:spark-vendors';
	import type { Vendor } from '$lib/features/models/vendors';
	import type { Snippet } from 'svelte';
	import BrandMark from './BrandMark.svelte';

	interface Props {
		vendor: Vendor | undefined;
		image?: string;
		custom?: string;
		fallbackAction?: Snippet;
	}

	let { vendor, image, custom, fallbackAction }: Props = $props();
	let broken = $state<string[]>([]);

	const logo = $derived(vendor?.icon ? `${folder}/${vendor.icon}.${endings[vendor.icon] ?? 'svg'}` : undefined);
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
	<span class="vendor-mark generic"><BrandMark size="100%" tone="mono" /></span>
	{@render fallbackAction?.()}
{/if}

<style>
	.vendor-mark { width: 78%; height: 78%; display: block; flex: none; }
	img.vendor-mark { object-fit: contain; }
	.mono { background: currentColor; mask: var(--mark) center / contain no-repeat; }
</style>
