<script lang="ts">
	import Hive from '$lib/design-system/components/Hive.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	const i18n = useI18n();
</script>

<div class="empty">
	<div>
		<Hive rings={2} size={9} gap={2} width={92} height={84} lit="none" />
		<h2>{i18n.t('notFound.title')}</h2>
		<p>{i18n.t('notFound.body')}</p>
		<p><a href="#/chat">{i18n.t('notFound.back')}</a></p>
	</div>
</div>

<style>
	a { color: var(--accent); font-weight: 600; }
</style>
