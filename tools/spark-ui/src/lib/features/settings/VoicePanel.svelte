<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import LanguageSelect from '$lib/features/voice/LanguageSelect.svelte';
	import { listMicrophones, MicrophoneError, nameMicrophones, type Microphone } from '$lib/features/voice/recorder';
	import { chooseModel, knowsLanguage, type VoiceSettings } from '$lib/features/voice/settings';
	import SpeechModel from '$lib/features/voice/SpeechModel.svelte';
	import { useVoice, voiceProblem } from '$lib/features/voice/voice.svelte';
	import { formatBytes } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	// Settings > Voice (13.1 to 13.4): the microphone, what a recording becomes, the language, the speech model and the sound.
	const voice = useVoice();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();
	let microphones = $state<Microphone[]>([]);
	// A choice that was not saved goes back to what the manager has.
	let failures = $state(0);
	// Windows gives the names only after the microphone was allowed once.
	const unnamed = $derived(microphones.length > 0 && microphones.every((item) => !item.name));
	const settings = $derived(voice.settings);
	const microphoneOptions = $derived([
		{ value: '', label: i18n.t('voice.microphoneDefault') },
		...microphones.filter((item) => item.name).map((item) => ({ value: item.id, label: item.name })),
		...(settings.microphone && !microphones.some((item) => item.name && item.id === settings.microphone) ? [{ value: settings.microphone, label: i18n.t('voice.microphoneGone') }] : [])
	]);
	const hebrew = $derived(settings.language === 'he');
	const modelOptions = $derived(
		voice.models
			.filter((model) => knowsLanguage(model, settings.language))
			.map((model) => ({ value: model.id, label: `${model.name} (${formatBytes(i18n.locale, model.size_bytes)})` }))
	);

	async function save(patch: Partial<VoiceSettings>) {
		try {
			await voice.save(patch);
		} catch {
			failures += 1;
			toast.show(i18n.t('voice.notSaved'), { tone: 'error' });
		}
	}

	async function showNames() {
		try {
			microphones = await nameMicrophones();
		} catch (reason) {
			toast.show(i18n.t(reason instanceof MicrophoneError ? voiceProblem(reason) : 'voice.micBusy'), { tone: 'error' });
		}
	}

	onMount(() => {
		const read = () => void listMicrophones().then((list) => (microphones = list));
		read();
		navigator.mediaDevices?.addEventListener('devicechange', read);
		return () => navigator.mediaDevices?.removeEventListener('devicechange', read);
	});
</script>

{#snippet toggle(ids: { titleId: string; descId?: string }, key: 'micButton' | 'transcripts' | 'boost' | 'noise' | 'echo' | 'gain')}
	<Switch checked={settings[key]} aria-labelledby={ids.titleId} aria-describedby={ids.descId} onchange={(event) => void save({ [key]: event.currentTarget.checked })} />
{/snippet}

<div class="spanel-inner" data-panel="voice">
	<header class="spanel-head">
		<h2>{i18n.t('settings.voice')}</h2>
		<div class="page-sub">{i18n.t('voice.sub')}</div>
	</header>
	{#if live.voice && !voice.available}<div class="callout off"><Icon name="alert" /><div class="grow">{i18n.t('voice.unavailable')}</div></div>{/if}

	{#key failures}
	<SettingGroup title={i18n.t('voice.recording')}>
		<SettingRow icon="mic" title={i18n.t('voice.mode')} description={i18n.t('voice.modeDesc')}>
			{#snippet control(ids)}
				<Segmented
					labelledby={ids.titleId}
					describedby={ids.descId}
					value={settings.mode}
					options={[
						{ value: 'auto', label: i18n.t('voice.modeAuto') },
						{ value: 'dictate', label: i18n.t('voice.modeDictate') }
					]}
					onchange={(mode) => void save({ mode })}
				/>
			{/snippet}
		</SettingRow>
		<SettingRow icon="mic" title={i18n.t('voice.microphone')} description={i18n.t('voice.microphoneDesc')}>
			{#snippet extra()}{#if unnamed}<LinkButton onclick={() => void showNames()}>{i18n.t('voice.microphoneNames')}</LinkButton>{/if}{/snippet}
			{#snippet control(ids)}<Select options={microphoneOptions} value={settings.microphone} aria-labelledby={ids.titleId} aria-describedby={ids.descId} onchange={(microphone) => void save({ microphone })} />{/snippet}
		</SettingRow>
		<SettingRow icon="mic" title={i18n.t('voice.micButton')} description={i18n.t('voice.micButtonDesc')}>
			{#snippet control(ids)}{@render toggle(ids, 'micButton')}{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('voice.transcription')}>
		<SettingRow icon="lang" title={i18n.t('voice.language')} description={i18n.t('voice.languageDesc')}>
			{#snippet control(ids)}<LanguageSelect labelledby={ids.titleId} describedby={ids.descId} />{/snippet}
		</SettingRow>
		<SettingRow icon="model" title={i18n.t('voice.model')} description={i18n.t(hebrew ? 'voice.modelHebrew' : 'voice.modelOther')}>
			{#snippet extra()}{#if voice.model}{i18n.t('voice.modelCredit', { name: voice.model.name, credit: voice.model.credit, license: voice.model.license })}{/if} <LinkButton iconEnd="next" onclick={() => void goto('#/models?kind=dictation')}>{i18n.t('kind.allDictation')}</LinkButton>{/snippet}
			{#snippet control(ids)}
				<div class="model">
					<LevelGate min="advanced">
						<Select options={modelOptions} value={voice.model?.id ?? ''} aria-labelledby={ids.titleId} aria-describedby={ids.descId} onchange={(model) => void save(chooseModel(settings, model))} />
					</LevelGate>
					<SpeechModel removable />
				</div>
			{/snippet}
		</SettingRow>
		<SettingRow icon="file" title={i18n.t('voice.transcripts')} description={i18n.t('voice.transcriptsDesc')}>
			{#snippet control(ids)}{@render toggle(ids, 'transcripts')}{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('voice.quality')} min="advanced">
		<SettingRow icon="activity" title={i18n.t('voice.boost')} description={i18n.t('voice.boostDesc')}>
			{#snippet control(ids)}{@render toggle(ids, 'boost')}{/snippet}
		</SettingRow>
		<SettingRow icon="activity" title={i18n.t('voice.noise')} description={i18n.t('voice.noiseDesc')}>
			{#snippet control(ids)}{@render toggle(ids, 'noise')}{/snippet}
		</SettingRow>
		<SettingRow icon="activity" title={i18n.t('voice.echo')} description={i18n.t('voice.echoDesc')}>
			{#snippet control(ids)}{@render toggle(ids, 'echo')}{/snippet}
		</SettingRow>
		<SettingRow icon="activity" title={i18n.t('voice.gain')} description={i18n.t('voice.gainDesc')}>
			{#snippet control(ids)}{@render toggle(ids, 'gain')}{/snippet}
		</SettingRow>
	</SettingGroup>
	{/key}
</div>

<style>
	.off { margin-top: 18px; }
	.model { display: grid; gap: 8px; justify-items: end; }
</style>
