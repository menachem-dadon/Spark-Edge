<script lang="ts">
	import Range from '$lib/design-system/components/Range.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import HintedHead from './HintedHead.svelte';

	// One number of a panel: its name and a box on the first line, and a slider over the whole width under them.
	interface Props {
		name: string;
		term: string;
		hint: string;
		// Null: nothing is set, and the box shows `empty`.
		value: number | null;
		empty?: string;
		min: number;
		max: number;
		// What the slider covers. Without a step there is no slider.
		from?: number;
		to?: number;
		step?: number;
		whole?: boolean;
		// The end of the slider means "no limit".
		endless?: boolean;
		source: string;
		changed: boolean;
		resetLabel: string;
		// Null: the box was emptied, or the slider is at its endless end.
		onChange: (value: number | null) => void;
		onReset: () => void;
	}

	let { name, term, hint, value, empty = '', min, max, from = min, to = max, step, whole = false, endless = false, source, changed, resetLabel, onChange, onReset }: Props = $props();
	const uid = $props.id();
	// Decimals of the step, so 0.1 + 0.2 stays 0.3.
	const digits = $derived(step === undefined || whole ? 0 : Math.max(2, (String(step).split('.')[1] ?? '').length));
	const slid = $derived(Math.min(to, Math.max(from, value ?? to)));
	let text = $state('');
	let at = $state(0);

	$effect.pre(() => {
		text = value === null ? '' : String(value);
		at = slid;
	});

	const back = () => (text = value === null ? '' : String(value));

	// Saves on Enter or when the box loses focus. A value outside the range goes back to the saved one.
	function commit() {
		const trimmed = text.trim().replace(',', '.');
		if (trimmed === '') {
			if (value !== null) onChange(null);
			back();
			return;
		}
		const parsed = Number(trimmed);
		if (!Number.isFinite(parsed) || (whole && !Number.isInteger(parsed)) || parsed < min || parsed > max) back();
		else if (parsed !== value) onChange(parsed);
		else back();
	}

	const chosen = () => (endless && at >= to ? null : Number(at.toFixed(digits)));
	function slide() {
		text = String(chosen() ?? '');
	}
	function settle() {
		const next = chosen();
		if (next !== value) onChange(next);
	}
</script>

<div class="row" data-setting={term}>
	<HintedHead {name} field="{uid}-box" nameId="{uid}-name" {term} {hint} {source} sourceId="{uid}-source" {changed} {resetLabel} {onReset}>
		{#snippet control()}
			<TextField variant="num" class="box" id="{uid}-box" inputmode={whole ? 'numeric' : 'decimal'} placeholder={empty} aria-describedby="{uid}-source" bind:value={text} onchange={commit} onkeydown={(event) => event.key === 'Enter' && commit()} />
		{/snippet}
	</HintedHead>
	{#if step !== undefined}
		<Range min={from} max={to} {step} output={false} bind:value={at} format={() => text || empty} aria-labelledby="{uid}-name" aria-describedby="{uid}-source" oninput={slide} onchange={settle} />
	{/if}
</div>

<style>
	.row { display: grid; }
	.row :global(.box) { width: 84px; height: var(--h-s); padding-inline: 6px; font-size: 13px; font-variant-numeric: tabular-nums; }
</style>
