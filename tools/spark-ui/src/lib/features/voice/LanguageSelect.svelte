<script lang="ts">
	import Select from '$lib/design-system/components/Select.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { speechLanguages } from './settings';
	import { useVoice } from './voice.svelte';

	// The language the user speaks, by its name in the language of the window.
	interface Props {
		id?: string;
		block?: boolean;
		labelledby?: string;
		describedby?: string;
		onSaved?: (language: string) => void;
		// Without it a notice says that the language was not saved.
		onFailed?: (language: string) => void;
	}

	let { id, block = false, labelledby, describedby, onSaved, onFailed }: Props = $props();
	const voice = useVoice();
	const i18n = useI18n();
	const toast = useToast();
	const options = $derived.by(() => {
		const names = new Intl.DisplayNames([i18n.locale], { type: 'language' });
		const list = speechLanguages.map((value) => ({ value: value as string, label: names.of(value) ?? value })).sort((a, b) => a.label.localeCompare(b.label, i18n.locale));
		// The language of the window comes first, then the choice that finds the language by itself.
		return [...list.filter((item) => item.value === i18n.locale), { value: 'auto', label: i18n.t('voice.languageAuto') }, ...list.filter((item) => item.value !== i18n.locale)];
	});

	function choose(language: string) {
		voice.save({ language }).then(() => onSaved?.(language), () => (onFailed ? onFailed(language) : toast.show(i18n.t('voice.notSaved'), { tone: 'error' })));
	}
</script>

<Select {id} {block} {options} value={voice.settings.language} aria-labelledby={labelledby} aria-describedby={describedby} data-voice-language onchange={choose} />
