<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LevelBadge from '$lib/design-system/components/LevelBadge.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	const i18n = useI18n();
</script>

<ul class="demo">
	<li><Icon name="check" />{i18n.t('gallery.levelAll')}</li>
	<LevelGate min="advanced"><li data-level="advanced"><Icon name="check" />{i18n.t('gallery.levelAdvancedUp')}<LevelBadge level="advanced" /></li></LevelGate>
	<LevelGate min="developer"><li data-level="developer"><Icon name="check" />{i18n.t('gallery.levelDeveloperOnly')}<LevelBadge level="developer" /></li></LevelGate>
</ul>

<style>
	.demo { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; font-size: 13.5px; }
	li { display: flex; align-items: center; gap: 8px; }
	li :global(svg.i) { width: 16px; height: 16px; color: var(--success); }
</style>
