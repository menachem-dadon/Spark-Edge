<script lang="ts">
	import type { Snippet } from 'svelte';
	import Digits from '$lib/design-system/components/Digits.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { useI18n } from '$lib/state/ui-scope';
	import Spark from './Spark.svelte';

	interface Props {
		// Names the card for the tests.
		id: string;
		icon: IconName;
		label: string;
		// null: nothing was measured yet.
		value: string | null;
		unit: string;
		// "58%" has no space before the unit.
		tight?: boolean;
		text: string;
		spark?: readonly number[];
		// The model writes now: a new number shows at once, and takes no time from it.
		still?: boolean;
		children?: Snippet;
	}

	let { id, icon, label, value, unit, tight = false, text, spark, still = false, children }: Props = $props();
	const i18n = useI18n();
</script>

<div class="metric" data-metric={id}>
	<div class="k"><Icon name={icon} />{label}</div>
	{#if value === null}<div class="v none">{i18n.t('activity.noValue')}</div>{:else}<div class="v">{#if tight}<bdi dir="ltr"><Digits text={value} {still} /><small>{unit}</small></bdi>{:else}<bdi><Digits text={value} {still} /></bdi>{' '}<small>{unit}</small>{/if}</div>{/if}
	<div class="x">{text}</div>
	{#if spark}<Spark values={spark} />{/if}
	{@render children?.()}
</div>

<style>
	.metric { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-card); padding: 14px 16px 12px; display: grid; gap: 4px; align-content: start; }
	.k { font-size: 12.5px; color: var(--text-2); display: flex; align-items: center; gap: 6px; }
	.k :global(svg.i) { width: 15px; height: 15px; }
	.v { font-size: 26px; font-weight: 600; line-height: 1.2; }
	.v small { font-size: 13px; font-weight: 400; color: var(--text-2); }
	.v.none { font-size: 15px; font-weight: 400; color: var(--text-2); line-height: 31px; }
	.x { font-size: 12px; color: var(--text-2); line-height: 1.5; min-height: 36px; }
	.metric :global(.meter) { margin-top: 10px; }
</style>
