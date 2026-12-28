<script lang="ts">
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import HintedHead from './HintedHead.svelte';
	import NumberRow from './NumberRow.svelte';
	import { defaultSamplers, fits, samplingFields, samplingGroups, samplingTerms, savedValue, sourceOf, type ActiveProfile, type SamplingField, type SamplingKey, type SamplingValues } from './values';

	// The sampling settings, in the panel of a conversation and on the page of a model.
	interface Props {
		// main: the five that are used most. more: the others, for a developer.
		part: 'main' | 'more';
		profile: ActiveProfile;
		// The values over the profile that are not saved in it.
		changes: SamplingValues;
		onChange: (key: SamplingKey, value: number | string) => void;
		onReset: (key: SamplingKey) => void;
	}

	let { part, profile, changes, onChange, onReset }: Props = $props();
	const i18n = useI18n();
	const uid = $props.id();
	const saved = (key: SamplingKey) => savedValue(key, profile);
	const now = (key: SamplingKey) => changes[key] ?? saved(key);
	const changed = (key: SamplingKey) => changes[key] !== undefined;
	const source = (key: SamplingKey) => i18n.t(`smp.from.${sourceOf(key, profile, changes)}`);
	const resetLabel = (key: SamplingKey) => i18n.t('smp.back', { name: i18n.t(`smp.name.${key}`), value: String((key === 'seed' ? seedOf(saved(key)) : saved(key)) ?? i18n.t('smp.random')) });

	let samplers = $state('');
	$effect.pre(() => {
		samplers = String(now('samplers'));
	});

	function setNumber(key: SamplingKey, value: number | null) {
		if (value === null || value === saved(key)) onReset(key);
		else onChange(key, value);
	}

	// The engine takes -1 as a new seed for each answer, and the box is empty then.
	const seedOf = (value: number | string | null) => (value === -1 ? null : (value as number | null));
	const setSeed = (value: number | null) => (value === seedOf(saved('seed')) ? onReset('seed') : onChange('seed', value ?? -1));

	function setSamplers() {
		const value = samplers.split(';').map((item) => item.trim()).filter(Boolean).join(';');
		if (!fits('samplers', value) || value === saved('samplers')) {
			onReset('samplers');
			samplers = String(saved('samplers'));
		} else onChange('samplers', value);
	}
</script>

{#snippet number(field: SamplingField)}
	<NumberRow
		name={i18n.t(`smp.name.${field.key}`)}
		term={samplingTerms[field.key]}
		hint={i18n.t(`smp.hint.${field.key}`)}
		value={now(field.key) as number}
		min={field.min}
		max={field.max}
		from={field.from}
		to={field.to}
		step={field.step}
		whole={field.step >= 1}
		source={source(field.key)}
		changed={changed(field.key)}
		resetLabel={resetLabel(field.key)}
		onChange={(value) => setNumber(field.key, value)}
		onReset={() => onReset(field.key)}
	/>
{/snippet}

{#if part === 'main'}
	{#each samplingFields as field (field.key)}
		<LevelGate min={field.level}>{@render number(field)}</LevelGate>
	{/each}
{:else}
	{#each samplingGroups as group (group.title)}
		<div class="group" role="group" aria-labelledby="{uid}-{group.title}">
			<h4 id="{uid}-{group.title}">{i18n.t(group.title)}</h4>
			<p>{i18n.t(group.hint)}</p>
			{#each group.fields as field (field.key)}{@render number(field)}{/each}
		</div>
	{/each}
	<div data-setting={samplingTerms.samplers}>
		<HintedHead name={i18n.t('smp.name.samplers')} field="{uid}-samplers" term={samplingTerms.samplers} hint={i18n.t('smp.hint.samplers')} source={source('samplers')} sourceId="{uid}-samplers-source" changed={changed('samplers')} resetLabel={i18n.t('smp.backOrder')} onReset={() => onReset('samplers')} />
		<TextField variant="mono" id="{uid}-samplers" aria-describedby="{uid}-samplers-source" placeholder={defaultSamplers} spellcheck="false" bind:value={samplers} onchange={setSamplers} onkeydown={(event) => event.key === 'Enter' && setSamplers()} />
	</div>
	<NumberRow
		name={i18n.t('smp.name.seed')}
		term={samplingTerms.seed}
		hint={i18n.t('smp.hint.seed')}
		value={seedOf(now('seed'))}
		empty={i18n.t('smp.random')}
		min={0}
		max={4_294_967_295}
		whole
		source={source('seed')}
		changed={changed('seed')}
		resetLabel={resetLabel('seed')}
		onChange={setSeed}
		onReset={() => onReset('seed')}
	/>
{/if}

<style>
	.group { display: grid; gap: 14px; padding-bottom: 14px; border-bottom: 1px solid var(--line-soft); }
	h4 { margin: 0; font-size: 13px; }
	p { margin: -10px 0 0; font-size: 12px; line-height: 1.55; color: var(--text-2); }
	:global([data-setting='Samplers']) > :global(.field) { margin-top: 6px; }
</style>
