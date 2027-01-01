<script lang="ts">
	import { goto } from '$app/navigation';
	import type { VoiceModel } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Help from '$lib/design-system/components/Help.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import VendorMark from '$lib/design-system/components/VendorMark.svelte';
	import Waiting from '$lib/design-system/components/Waiting.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { waits } from '$lib/design-system/waiting.svelte';
	import LanguageSelect from '$lib/features/voice/LanguageSelect.svelte';
	import { chooseModel, knowsLanguage } from '$lib/features/voice/settings';
	import SpeechModel from '$lib/features/voice/SpeechModel.svelte';
	import { useVoice } from '$lib/features/voice/voice.svelte';
	import { formatBytes } from '$lib/format';
	import '$lib/i18n/messages/he-help';
	import { useLive } from '$lib/state/live.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import { vendorOf } from './vendors';

	// The dictation models that Spark Edge knows: which ones are on this computer, which one dictation uses, and their downloads.
	// Dictation loads the model that it needs by itself.
	const voice = useVoice();
	const live = useLive();
	const i18n = useI18n();
	const explain = useExplain();
	const language = $derived(explain('voice.languageDesc'));
	const toast = useToast();
	const uid = $props.id();
	const wait = waits(() => !live.voice);
	const languageNames = $derived(new Intl.DisplayNames([i18n.locale], { type: 'language' }));

	function use(model: VoiceModel) {
		voice.save(chooseModel(voice.settings, model)).catch(() => toast.show(i18n.t('voice.notSaved'), { tone: 'error' }));
	}
</script>

<p class="about">{i18n.t('voice.needsAbout')}</p>
{#if live.voice && !voice.available}<div class="callout"><Icon name="alert" /><div class="grow">{i18n.t('voice.unavailable')}</div></div>{/if}
<div class="toolbar">
	<span id="{uid}-language">{i18n.t('voice.language')}</span>
	<LanguageSelect labelledby="{uid}-language" describedby={language.short ? `${uid}-about` : undefined} />
	{#if language.short}<span class="note" id="{uid}-about">{language.short}</span>{/if}
	<Help name={i18n.t('voice.language')} text={language.help ?? ''} />
	<div class="end"><LinkButton iconEnd="next" onclick={() => void goto('#/settings/voice')}>{i18n.t('kind.voiceSettings')}</LinkButton></div>
</div>

{#if !live.voice || wait.stage === 'shape'}
	<Waiting text={i18n.t('library.loading')} shape={wait.stage === 'shape'} kind="rows" count={5} height={72} />
{:else}
	<ul class="model-list">
		{#each voice.models as model (model.id)}
			{@const chosen = voice.model?.id === model.id}
			<li class="result" data-dictation={model.id}>
				<span class="hex-tile" aria-hidden="true"><VendorMark vendor={vendorOf({ display_name: model.name, path: '', metadata: undefined, org: model.credit })} /></span>
				<div class="who">
					<div class="mname">
						<bdi>{model.name}</bdi>
						{#if chosen && model.installed}<span class="pill pill-live"><span class="d"></span>{i18n.t('kind.inUse')}</span>{:else if chosen}<span class="tag">{i18n.t('discover.recommended')}</span>{/if}
					</div>
					<div class="mtags">
						<span class="tag">{model.languages.length ? model.languages.map((language) => languageNames.of(language) ?? language).join(', ') : i18n.t('kind.manyLanguages')}</span>
						<span class="tag ltr">{formatBytes(i18n.locale, model.size_bytes)}</span>
						<span class="tag">{i18n.t('voice.credit', { credit: model.credit, license: model.license })}</span>
					</div>
				</div>
				<div class="does">
					{#if model.installed && !chosen && knowsLanguage(model, voice.settings.language)}<Button size="sm" aria-label={i18n.t('kind.useFor', { model: model.name })} onclick={() => use(model)}>{i18n.t('kind.use')}</Button>{/if}
					<SpeechModel {model} removable />
				</div>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.about { max-width: 760px; margin: 14px 0 0; font-size: 13px; line-height: 1.65; color: var(--text-2); }
	.callout { margin-top: 14px; }
	.toolbar { font-size: 13px; font-weight: 600; }
	.note { font-weight: 400; color: var(--text-2); }
	.model-list { list-style: none; margin: 0; padding: 0; }
	.who { min-width: 0; }
	.does { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; }
	/* The size of the file is in the button, and every button is as wide. */
	.does :global(.btn-primary) { min-width: 148px; }
	@media (max-width: 760px) {
		.result { grid-template-columns: 44px minmax(0, 1fr); }
		.does { grid-column: 2; justify-content: flex-start; }
	}
</style>
