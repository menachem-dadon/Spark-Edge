<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Sheet from '$lib/design-system/components/Sheet.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import PromptFields from './PromptFields.svelte';
	import PromptText from './PromptText.svelte';
	import type { Prompt } from './types';
	import { fillPrompt, variablesOf } from './variables';

	// The variables of a prompt that was chosen after "/" in the message box.
	interface Props {
		prompt: Prompt | null;
		onClose: () => void;
		onInsert: (text: string) => void;
		onCloseFocus: () => boolean;
	}

	let { prompt, onClose, onInsert, onCloseFocus }: Props = $props();
	const i18n = useI18n();
	let values = $state<Record<string, string>>({});

	$effect.pre(() => {
		void prompt;
		values = {};
	});

	const insert = () => prompt && onInsert(fillPrompt(prompt.text, values));
</script>

<Sheet open={prompt !== null} title={i18n.t('slash.fill', { name: prompt?.name ?? '' })} onOpenChange={(open) => !open && onClose()} {onCloseFocus}>
	{#snippet tile()}<span class="app-tile" aria-hidden="true"><Icon name="book" /></span>{/snippet}
	{#if prompt}
		<p class="text" dir="auto"><PromptText text={prompt.text} /></p>
		<PromptFields names={variablesOf(prompt.text)} bind:values onEnter={insert} />
	{/if}
	{#snippet footer()}
		<span class="grow"></span>
		<Button variant="ghost" onclick={onClose}>{i18n.t('common.cancel')}</Button>
		<Button variant="primary" onclick={insert}>{i18n.t('prompts.insert')}</Button>
	{/snippet}
</Sheet>

<style>
	.text { margin: 0; line-height: 1.65; color: var(--text-2); font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
