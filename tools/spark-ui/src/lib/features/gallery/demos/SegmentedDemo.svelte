<script lang="ts">
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	const i18n = useI18n();
	let width = $state<'narrow' | 'normal' | 'wide'>('normal');
	let permission = $state<'ask' | 'always' | 'block'>('ask');
	let area = $state<'library' | 'discover' | 'downloads'>('library');
</script>

<div class="demo">
	<Segmented
		label={i18n.t('gallery.width')}
		bind:value={width}
		options={[
			{ value: 'narrow', label: i18n.t('gallery.widthNarrow') },
			{ value: 'normal', label: i18n.t('gallery.widthNormal') },
			{ value: 'wide', label: i18n.t('gallery.widthWide') }
		]}
	/>
	<Segmented
		size="sm"
		label={i18n.t('gallery.permission')}
		bind:value={permission}
		options={[
			{ value: 'ask', label: i18n.t('gallery.permAsk') },
			{ value: 'always', label: i18n.t('gallery.permAlways') },
			{ value: 'block', label: i18n.t('gallery.permBlock') }
		]}
	/>
	<Segmented
		label={i18n.t('gallery.modelTabs')}
		bind:value={area}
		options={[
			{ value: 'library', label: i18n.t('gallery.tabLibrary'), icon: 'models' },
			{ value: 'discover', label: i18n.t('gallery.tabDiscover'), icon: 'search' },
			{ value: 'downloads', label: i18n.t('gallery.tabDownloads'), icon: 'download', count: 2 }
		]}
	/>
</div>

<style>
	.demo { display: grid; gap: 12px; justify-items: start; }
</style>
