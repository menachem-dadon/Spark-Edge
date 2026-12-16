<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	// Settings > Voice. Recording and transcription come in wave UI-11: the panel shows the approved layout, and its
	// controls stay off until then.
	const i18n = useI18n();
</script>

<div class="spanel-inner" data-panel="voice" data-soon="UI-11">
	<header class="spanel-head">
		<h2>{i18n.t('settings.voice')}</h2>
		<div class="page-sub">{i18n.t('voice.sub')}</div>
	</header>
	<div class="callout info soon"><Icon name="clock" /><div class="grow">{i18n.t('voice.soon')}</div></div>

	<SettingGroup title={i18n.t('voice.recording')}>
		<SettingRow icon="mic" title={i18n.t('voice.mode')} description={i18n.t('voice.modeDesc')}>
			{#snippet control(ids)}
				<Segmented
					disabled
					labelledby={ids.titleId}
					describedby={ids.descId}
					value="auto"
					options={[
						{ value: 'auto', label: i18n.t('voice.modeAuto') },
						{ value: 'dictate', label: i18n.t('voice.modeDictate') }
					]}
				/>
			{/snippet}
		</SettingRow>
		<SettingRow icon="mic" title={i18n.t('voice.microphone')} description={i18n.t('voice.microphoneDesc')}>
			{#snippet control(ids)}<Select disabled options={[{ value: 'default', label: i18n.t('voice.microphoneDefault') }]} value="default" aria-labelledby={ids.titleId} aria-describedby={ids.descId} />{/snippet}
		</SettingRow>
		<SettingRow icon="mic" title={i18n.t('voice.micButton')} description={i18n.t('voice.micButtonDesc')}>
			{#snippet control(ids)}<Switch disabled checked aria-labelledby={ids.titleId} aria-describedby={ids.descId} />{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('voice.transcription')}>
		<SettingRow icon="lang" title={i18n.t('voice.model')} description={i18n.t('voice.modelDesc')}>
			{#snippet control(ids)}<Select disabled options={[{ value: 'auto', label: i18n.t('voice.modelAuto') }]} value="auto" aria-labelledby={ids.titleId} aria-describedby={ids.descId} />{/snippet}
		</SettingRow>
		<SettingRow icon="file" title={i18n.t('voice.transcripts')} description={i18n.t('voice.transcriptsDesc')}>
			{#snippet control(ids)}<Switch disabled checked aria-labelledby={ids.titleId} aria-describedby={ids.descId} />{/snippet}
		</SettingRow>
		<SettingRow icon="lang" min="advanced" title={i18n.t('voice.language')} description={i18n.t('voice.languageDesc')}>
			{#snippet control(ids)}<TextField variant="num" disabled value={i18n.locale} aria-labelledby={ids.titleId} aria-describedby={ids.descId} />{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('voice.quality')} min="advanced">
		<SettingRow icon="activity" title={i18n.t('voice.boost')} description={i18n.t('voice.boostDesc')}>
			{#snippet control(ids)}<Switch disabled checked aria-labelledby={ids.titleId} aria-describedby={ids.descId} />{/snippet}
		</SettingRow>
		<SettingRow icon="activity" title={i18n.t('voice.noise')} description={i18n.t('voice.noiseDesc')}>
			{#snippet control(ids)}<Switch disabled aria-labelledby={ids.titleId} aria-describedby={ids.descId} />{/snippet}
		</SettingRow>
		<SettingRow icon="activity" title={i18n.t('voice.echo')} description={i18n.t('voice.echoDesc')}>
			{#snippet control(ids)}<Switch disabled aria-labelledby={ids.titleId} aria-describedby={ids.descId} />{/snippet}
		</SettingRow>
		<SettingRow icon="activity" title={i18n.t('voice.gain')} description={i18n.t('voice.gainDesc')}>
			{#snippet control(ids)}<Switch disabled aria-labelledby={ids.titleId} aria-describedby={ids.descId} />{/snippet}
		</SettingRow>
	</SettingGroup>
</div>

<style>
	.soon { margin-top: 18px; }
</style>
