<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import Fill from '$lib/design-system/components/Fill.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import type { VoiceModel } from '$lib/api/types';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { formatBytes } from '$lib/format';
	import { useI18n } from '$lib/state/ui-scope';
	import { downloadProblem, useVoice, voiceProblem } from './voice.svelte';

	// Whether a speech model is here, and the button that downloads it.
	interface Props {
		// Without it: the model of the chosen language.
		model?: VoiceModel;
		// The model can be deleted here.
		removable?: boolean;
	}

	let { model: given, removable = false }: Props = $props();
	const voice = useVoice();
	const i18n = useI18n();
	const toast = useToast();
	const model = $derived(given ?? voice.model);
	const percent = $derived(model ? Math.min(100, Math.floor((model.downloaded_bytes / model.size_bytes) * 100)) : 0);

	async function change(action: 'download' | 'cancel' | 'remove') {
		if (!model) return;
		try {
			await voice.change(action, model.id);
			if (action === 'remove') toast.say(i18n.t('voice.removed', { name: model.name }));
		} catch (reason) {
			toast.show(i18n.t(voiceProblem(reason)), { tone: 'error' });
		}
	}
</script>

{#if model}
	<div class="speech" data-speech-model={model.id}>
		{#if model.downloading}
			<div class="progress" role="progressbar" aria-label={i18n.t('voice.downloadingName', { name: model.name })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><Fill value={percent / 100} /></div>
			<span class="muted">{i18n.t('voice.downloading', { done: formatBytes(i18n.locale, model.downloaded_bytes), total: formatBytes(i18n.locale, model.size_bytes) })}</span>
			<IconButton size="sm" icon="x" label={i18n.t('voice.downloadCancel')} onclick={() => void change('cancel')} />
		{:else if model.installed}
			<span class="here"><Icon name="check" />{i18n.t('voice.installed')}</span>
			{#if removable}<IconButton size="sm" icon="trash" label={i18n.t('voice.remove', { name: model.name })} onclick={() => void change('remove')} />{/if}
		{:else}
			{#if model.error}<span class="problem" role="alert"><Icon name="alert" />{i18n.t(downloadProblem(model.error))}</span>{/if}
			<Button size="sm" variant="primary" icon={model.error ? 'refresh' : 'download'} disabled={!voice.available} onclick={() => void change('download')}>{i18n.t(model.error ? 'voice.downloadAgain' : 'voice.download', { size: formatBytes(i18n.locale, model.size_bytes) })}</Button>
		{/if}
	</div>
{/if}

<style>
	.speech { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 10px; font-size: 13px; }
	.progress { width: 160px; }
	.here { display: inline-flex; align-items: center; gap: 6px; color: var(--success); }
	.problem { display: inline-flex; align-items: center; gap: 6px; color: var(--danger); max-width: 260px; }
	.here :global(svg.i), .problem :global(svg.i) { width: 15px; height: 15px; flex: none; }
</style>
