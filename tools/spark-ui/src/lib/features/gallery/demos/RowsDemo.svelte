<script lang="ts">
	import Range from '$lib/design-system/components/Range.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import TextArea from '$lib/design-system/components/TextArea.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	const i18n = useI18n();
	let size = $state(15);
	let width = $state<'narrow' | 'normal' | 'wide'>('normal');
	let motion = $state(false);
	let tabs = $state(true);
	let css = $state('.msg-ai { line-height: 1.9; }');
</script>

<div class="demo">
	<SettingGroup title={i18n.t('gallery.groupReading')}>
		<SettingRow icon="lang" title={i18n.t('gallery.textSize')} description={i18n.t('gallery.rowTextSizeDesc')}>
			{#snippet control({ titleId, descId })}<Range bind:value={size} min={12} max={20} unit="px" aria-labelledby={titleId} aria-describedby={descId} />{/snippet}
		</SettingRow>
		<SettingRow icon="columns" title={i18n.t('gallery.width')} description={i18n.t('gallery.rowWidthDesc')}>
			{#snippet control({ titleId, descId })}
				<Segmented
					labelledby={titleId}
					describedby={descId}
					bind:value={width}
					options={[
						{ value: 'narrow', label: i18n.t('gallery.widthNarrow') },
						{ value: 'normal', label: i18n.t('gallery.widthNormal') },
						{ value: 'wide', label: i18n.t('gallery.widthWide') }
					]}
				/>
			{/snippet}
		</SettingRow>
		<SettingRow icon="sparkle" title={i18n.t('gallery.switchMotion')} description={i18n.t('gallery.rowMotionDesc')}>
			{#snippet control({ titleId, descId })}<Switch bind:checked={motion} aria-labelledby={titleId} aria-describedby={descId} />{/snippet}
		</SettingRow>
	</SettingGroup>
	<SettingGroup title={i18n.t('gallery.groupModelNames')} min="advanced">
		<SettingRow icon="list" title={i18n.t('gallery.rowTabs')} description={i18n.t('gallery.rowTabsDesc')}>
			{#snippet control({ titleId, descId })}<Switch bind:checked={tabs} aria-labelledby={titleId} aria-describedby={descId} />{/snippet}
		</SettingRow>
	</SettingGroup>
	<SettingGroup title={i18n.t('gallery.groupDeveloper')} min="developer">
		<SettingRow icon="code" title={i18n.t('gallery.rowCss')} description={i18n.t('gallery.rowCssDesc')} layout="stack">
			{#snippet control({ titleId, descId })}<TextArea mono bind:value={css} aria-labelledby={titleId} aria-describedby={descId} />{/snippet}
		</SettingRow>
	</SettingGroup>
</div>

<style>
	.demo :global(.sgroup-title) { margin-block-start: 4px; }
	.demo :global(section + section .sgroup-title) { margin-block-start: 24px; }
</style>
