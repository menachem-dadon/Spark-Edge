<script lang="ts">
	import type { LibraryModel } from '$lib/api/types';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import PanelGroup from '$lib/features/sampling/PanelGroup.svelte';
	import ProfileBar from '$lib/features/sampling/ProfileBar.svelte';
	import { useSampling } from '$lib/features/sampling/sampling.svelte';
	import SamplingFields from '$lib/features/sampling/SamplingFields.svelte';
	import { activeProfile, type SamplingKey, type SamplingValues } from '$lib/features/sampling/values';
	import '$lib/i18n/messages/he-help';
	import { useExplain, useI18n } from '$lib/state/ui-scope';

	// The sampling profile on the page of its model: the same values that its conversations have. A change stays on the page until
	// it is saved.
	interface Props {
		model: LibraryModel;
		// Where the changes that were not saved have their bar (FloatBar.svelte).
		bars: HTMLElement | null;
	}

	let { model, bars }: Props = $props();
	const i18n = useI18n();
	const explain = useExplain();
	const about = $derived(explain('smp.pageHint'));
	const profiles = useSampling();
	let changes = $state<SamplingValues>({});
	const profile = $derived(activeProfile(undefined, model, profiles));

	const without = (keys: readonly string[]) => Object.fromEntries(Object.entries(changes).filter(([key]) => !keys.includes(key))) as SamplingValues;
	const set = (key: SamplingKey, value: number | string) => (changes = { ...changes, [key]: value });
	const reset = (key: SamplingKey) => (changes = without([key]));
	// A value that moved again while the save ran stays a change.
	const saved = (values: SamplingValues) => (changes = without(Object.keys(values).filter((key) => changes[key as SamplingKey] === values[key as SamplingKey])));
</script>

<SettingGroup title={i18n.t('smp.title')} help={about.help}>
	<div class="body" data-model-sampling>
		{#if about.short}<p class="hint">{about.short}</p>{/if}
		<div class="bar"><ProfileBar {model} {profile} {changes} {bars} onSaving={() => saved} onClear={() => (changes = {})} onPut={(values) => (changes = values)} /></div>
		<div class="fields"><SamplingFields part="main" {profile} {changes} onChange={set} onReset={reset} /></div>
		<LevelGate min="developer">
			<PanelGroup id="page-extended" title={i18n.t('smp.extended')} start={false}>
				<div class="fields more"><SamplingFields part="more" {profile} {changes} onChange={set} onReset={reset} /></div>
			</PanelGroup>
		</LevelGate>
	</div>
</SettingGroup>

<style>
	.body { display: grid; gap: 16px; padding: 16px 18px; }
	.hint { margin: 0; font-size: 13px; line-height: 1.6; color: var(--text-2); }
	.bar { max-width: 460px; }
	.fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 18px 32px; align-items: start; }
</style>
