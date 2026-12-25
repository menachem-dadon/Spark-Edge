<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LevelSlider from '$lib/design-system/components/LevelSlider.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { reasoningMenu, reasoningName, reasoningStops, restingLevel, type ReasoningCapabilities, type ReasoningProfile } from './reasoning';
	import type { ChatSettings } from './settings';

	// How much the model of the conversation thinks before it answers: over the message box, and in the settings of the conversation.
	interface Props {
		settings: ChatSettings;
		caps: ReasoningCapabilities | undefined;
		profile: ReasoningProfile;
		// The depth on the page of the model.
		saved: string | undefined;
		// The conversation chose its own level, so the arrow gives back the default.
		own: boolean;
		// The conversation has messages: a level of the model itself makes it read them again.
		started: boolean;
		onChange: (level: string) => void;
		onReset: () => void;
	}

	let { settings, caps, profile, saved, own, started, onChange, onReset }: Props = $props();
	const i18n = useI18n();
	let slider = $state<LevelSlider | null>(null);

	const menu = $derived(reasoningMenu(caps, profile));
	const stops = $derived(reasoningStops(menu, settings, profile, i18n.t));
	const value = $derived(stops.some((stop) => stop.value === settings.reasoning) ? settings.reasoning : null);
	const rest = $derived(restingLevel(menu, caps, saved));
	const standing = $derived(stops.find((stop) => stop.value === rest));

	export function focus() {
		slider?.focus();
	}
</script>

<LevelSlider
	bind:this={slider}
	label={i18n.t('chat.reasoningMenu')}
	{stops}
	{value}
	{rest}
	defaultLabel={reasoningName('model', i18n.t)}
	defaultHint={standing ? i18n.t('chat.reasonNow', { level: standing.label }) : i18n.t('chat.reasonModelHint')}
	resetLabel={i18n.t('chat.reasonReset')}
	canReset={own && value !== null}
	{onChange}
	{onReset}
/>
{#if menu.forcedOff || (caps?.prefix && menu.native.length && started)}
	<div class="notes">
		{#if menu.forcedOff}<p><Icon name="info" />{i18n.t('chat.reasonForcedOff')}</p>{/if}
		{#if caps?.prefix && menu.native.length && started}<p><Icon name="info" />{i18n.t('chat.reasonPrefix')}</p>{/if}
	</div>
{/if}

<style>
	.notes { display: grid; gap: 4px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--border); }
	p { display: flex; gap: 6px; margin: 0; font-size: 12px; line-height: 1.5; color: var(--text-2); text-align: start; }
	p :global(svg.i) { flex: none; width: 14px; height: 14px; margin-top: 2px; }
</style>
