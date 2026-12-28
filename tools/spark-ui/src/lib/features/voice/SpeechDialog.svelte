<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import FormField from '$lib/design-system/components/FormField.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Dialog from '$lib/design-system/components/Dialog.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import LanguageSelect from './LanguageSelect.svelte';
	import SpeechModel from './SpeechModel.svelte';
	import { useVoice } from './voice.svelte';

	// The microphone was pressed and there is no speech model yet: what it is, its size, and the download.
	interface Props {
		open: boolean;
		onStart: () => void;
		onCloseFocus?: () => boolean;
	}

	let { open = $bindable(), onStart, onCloseFocus }: Props = $props();
	const voice = useVoice();
	const i18n = useI18n();
</script>

<Dialog bind:open title={i18n.t('voice.needsTitle')} {onCloseFocus}>
	{#snippet tile()}<span class="app-tile" aria-hidden="true"><Icon name="mic" /></span>{/snippet}
	<div class="body">
		<p>{i18n.t('voice.needsAbout')}</p>
		<FormField label={i18n.t('voice.language')} hint={i18n.t(voice.settings.language === 'he' ? 'voice.needsHebrew' : 'voice.needsOther')}>
			{#snippet children({ id, hintId })}<LanguageSelect {id} block describedby={hintId} />{/snippet}
		</FormField>
		{#if voice.model}
			<div class="row">
				<div class="grow"><b><bdi>{voice.model.name}</bdi></b><div class="muted">{i18n.t('voice.credit', { credit: voice.model.credit, license: voice.model.license })}</div></div>
				<SpeechModel />
			</div>
		{/if}
	</div>
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (open = false)}>{i18n.t('common.cancel')}</Button>
		<Button variant="primary" icon="mic" disabled={!voice.ready} onclick={() => ((open = false), onStart())}>{i18n.t('voice.startNow')}</Button>
	{/snippet}
</Dialog>

<style>
	.body { display: grid; gap: 16px; }
	.body p { margin: 0; line-height: 1.6; }
	.row { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 12px 14px; border: 1px solid transparent; border-radius: var(--r-s); background: var(--inner); }
	.grow { flex: 1; min-width: 160px; }
	.muted { font-size: 13px; }
</style>
