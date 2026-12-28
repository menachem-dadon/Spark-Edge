<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import FormPopover from '$lib/design-system/components/FormPopover.svelte';
	import { lasting } from '$lib/design-system/lasting.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import PromptFields from './PromptFields.svelte';
	import PromptText from './PromptText.svelte';
	import type { Prompt } from './types';
	import { fillPrompt, variablesOf } from './variables';

	// The variables of a prompt that was chosen after "/" in the message box, or for the prompt of a conversation. The form stands
	// beside the text that they go into.
	interface Props {
		prompt: Prompt | null;
		anchor: HTMLElement | null;
		side?: 'top' | 'bottom';
		onClose: () => void;
		onInsert: (text: string) => void;
		onCloseFocus: () => boolean;
	}

	let { prompt: asked, anchor, side, onClose, onInsert, onCloseFocus }: Props = $props();
	const i18n = useI18n();
	const shown = lasting(() => asked);
	const prompt = $derived(shown.value);
	let values = $state<Record<string, string>>({});

	$effect.pre(() => {
		if (!asked) return;
		values = {};
	});

	const insert = () => prompt && onInsert(fillPrompt(prompt.text, values));
</script>

<FormPopover open={asked !== null} title={i18n.t('slash.fill', { name: prompt?.name ?? '' })} {anchor} {side} width={440} onOpenChange={(open) => !open && onClose()} {onCloseFocus}>
	{#if prompt}
		<p class="text" dir="auto"><PromptText text={prompt.text} /></p>
		<PromptFields names={variablesOf(prompt.text)} bind:values onEnter={insert} />
	{/if}
	{#snippet footer()}
		<Button variant="ghost" onclick={onClose}>{i18n.t('common.cancel')}</Button>
		<Button variant="primary" onclick={insert}>{i18n.t('prompts.insert')}</Button>
	{/snippet}
</FormPopover>

<style>
	.text { margin: 0; line-height: 1.65; color: var(--text-2); font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
