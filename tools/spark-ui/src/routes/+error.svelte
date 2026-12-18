<script lang="ts">
	import BrandMark from '$lib/design-system/components/BrandMark.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	const i18n = useI18n();
</script>

<div class="empty">
	<div>
		<BrandMark size={72} tone="mono" />
		<h2>{i18n.t('notFound.title')}</h2>
		<p>{i18n.t('notFound.body')}</p>
		<p><a href="#/chat">{i18n.t('notFound.back')}</a></p>
	</div>
</div>

<style>
	a { color: var(--accent); font-weight: 600; }
</style>
