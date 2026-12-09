<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	const i18n = useI18n();
	let sidebar = $state(true);
</script>

<div class="demo">
	<div class="line">
		<Button variant="primary" icon="play">{i18n.t('gallery.btnSaveRun')}</Button>
		<Button icon="wifi">{i18n.t('gallery.btnTest')}</Button>
		<Button variant="ghost" icon="copy">{i18n.t('gallery.btnCopy')}</Button>
		<Button variant="danger" icon="trash">{i18n.t('gallery.btnRemove')}</Button>
	</div>
	<div class="line">
		<Button size="sm" icon="refresh">{i18n.t('gallery.btnShowAgain')}</Button>
		<Button size="sm" variant="primary" disabled>{i18n.t('common.next')}</Button>
		<IconButton icon="sidebar" flip label={i18n.t('gallery.iconSidebar')} pressed={sidebar} onclick={() => (sidebar = !sidebar)} />
		<IconButton icon="dots" size="sm" label={i18n.t('gallery.iconMore')} />
		<LinkButton iconEnd="next">{i18n.t('gallery.btnManageModels')}</LinkButton>
	</div>
</div>

<style>
	.demo { display: grid; gap: 14px; }
	.line { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
</style>
