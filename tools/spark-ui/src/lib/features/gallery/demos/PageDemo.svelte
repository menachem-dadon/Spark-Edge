<script lang="ts">
	import BackLink from '$lib/design-system/components/BackLink.svelte';
	import Page from '$lib/design-system/components/Page.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	// The frame of a screen (wave UI-8.2): the head, with the back arrow of an inner page, stays in place, and only the body
	// scrolls. A small screen in a box shows it.
	const i18n = useI18n();
	const uid = $props.id();
</script>

<div class="demo">
	<Page>
		{#snippet head()}
			<div class="head">
				<BackLink href="#/gallery" label={i18n.t('gallery.pageBack')} />
				<h3 class="title">{i18n.t('gallery.pageTitle')}</h3>
			</div>
		{/snippet}
		<ul class="list">
			{#each { length: 10 } as _, i (i)}
				<li><input type="checkbox" id="{uid}-{i}" /><label for="{uid}-{i}">{i18n.t('gallery.pageRow', { n: i + 1 })}</label></li>
			{/each}
		</ul>
	</Page>
</div>

<style>
	.demo { height: 240px; display: flex; flex-direction: column; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--surface); overflow: hidden; }
	.head { display: flex; align-items: center; gap: 8px; padding-bottom: 12px; }
	.title { margin: 0; font: 600 18px/1.3 var(--font-display); }
	.list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
	.list li { display: flex; align-items: center; gap: 8px; }
</style>
