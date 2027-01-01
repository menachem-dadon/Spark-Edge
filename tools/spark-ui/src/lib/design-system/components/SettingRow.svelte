<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { Level } from '$lib/state/preferences.svelte';
	import type { IconName } from '../icons';
	import { tip } from '../tip';
	import type { SettingRowIds } from '../types';
	import Help from './Help.svelte';
	import Icon from './Icon.svelte';
	import IconButton from './IconButton.svelte';
	import LevelGate from './LevelGate.svelte';

	interface Props {
		title: string;
		// The line under the name. The whole explanation is in the "?" beside the name (useExplain gives both).
		short?: string;
		help?: string;
		// A line that shows something of now, such as a size.
		description?: string;
		icon: IconName;
		// The lowest detail level that shows the row. The group title carries the level tag, not the row.
		min?: Level;
		// "stack" puts a wide control (a text area, a long field) under the text. "beside" is for a control that is wide and still
		// stands beside the title; where there is no room for both it goes under the text, so nothing is cut.
		layout?: 'inline' | 'stack' | 'beside';
		// Content after the description, for example a link button.
		extra?: Snippet;
		// Extra content in the title line, for example a warning chip.
		titleExtra?: Snippet;
		// What opens under the whole row, such as a preview.
		below?: Snippet;
		// The title is a path or code: monospace and always left to right.
		mono?: boolean;
		// With onReset the row keeps a place for the arrow back to the default, which shows while the value is another one, and for
		// "Saved", which shows for a moment. So the control does not move when they come and go.
		changed?: boolean;
		saved?: boolean;
		// Why the last change was not saved. "Not saved" has the place of "Saved", and says why as a "?" does.
		problem?: string;
		onReset?: () => void;
		// A change here works only after the model loads again. A small sign says so before the change; false keeps its place, and a
		// text says it in other words.
		reload?: boolean | string;
		control: Snippet<[SettingRowIds]>;
	}

	let { title, short, help, description, icon, min = 'basic', layout = 'inline', extra, titleExtra, below, mono = false, changed = false, saved = false, problem, onReset, reload, control }: Props = $props();
	const i18n = useI18n();
	const reloadText = $derived(typeof reload === 'string' ? reload : i18n.t('common.afterReload'));
	const uid = $props.id();
	const described = $derived([help ? `${uid}-help` : short ? `${uid}-short` : '', description ? `${uid}-desc` : ''].filter(Boolean).join(' '));
	const ids: SettingRowIds = $derived({ controlId: `${uid}-control`, titleId: `${uid}-title`, descId: described || undefined });

	// The arrow goes away with the change that it took back, so the focus goes to the setting itself.
	let row = $state<HTMLElement | null>(null);
	let back = $state<HTMLButtonElement | null>(null);
	$effect.pre(() => {
		if (!changed && back && document.activeElement === back) void tick().then(() => row?.querySelector<HTMLElement>('.srow-ctrl > :not(.srow-marks):is(input, select, textarea, button), .srow-ctrl > :not(.srow-marks) :is(input, select, textarea, button)')?.focus());
	});
</script>

{#snippet marks()}
	{#if onReset}
		<span class="srow-marks">
			<span class="says">
				<span class={['saved', saved && 'on']} aria-hidden="true"><Icon name="check" />{i18n.t('common.saved')}</span>
				<button type="button" class={['saved bad', problem && 'on']} {...tip(problem)} data-tip-kind="help"><Icon name="alert" />{i18n.t('common.notSaved')}</button>
			</span>
			<IconButton bind:ref={back} class={changed ? 'back on' : 'back'} size="sm" icon="undo" label={i18n.t('common.toDefault', { name: title })} onclick={onReset} />
		</span>
	{/if}
{/snippet}

<LevelGate {min}>
	<div class={['srow', layout === 'stack' && 'stack-row', layout === 'beside' && 'beside-row']} bind:this={row}>
		<span class="srow-icon" aria-hidden="true"><Icon name={icon} /></span>
		<div class="srow-body">
			<div class="srow-text">
				<div class="srow-title">{#if mono}<bdi class="mono-in" id={ids.titleId}>{title}</bdi>{:else}<span id={ids.titleId}>{title}</span>{/if}{#if help}<Help name={title} text={help} />{/if}{#if reload !== undefined}<span class={['srow-reload', reload && 'on']} role="img" aria-hidden={!reload} aria-label={reloadText} data-tip={reload ? reloadText : undefined}><Icon name="refresh" /></span>{/if}{@render titleExtra?.()}{#if layout !== 'inline'}{@render marks()}{/if}</div>
				{#if help}<span class="sr-only" id="{uid}-help">{help}</span>{/if}
				{#if short}<div class="srow-desc" id="{uid}-short">{short}</div>{/if}
				{#if description}<div class="srow-desc" id="{uid}-desc">{description}</div>{/if}
				{#if extra}<div class="srow-desc">{@render extra()}</div>{/if}
			</div>
			<div class="srow-ctrl">{#if layout === 'inline'}{@render marks()}{/if}{@render control(ids)}</div>
		</div>
		{#if below}<div class="srow-below">{@render below()}</div>{/if}
	</div>
</LevelGate>

<style>
	.srow { display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 14px 18px; min-height: 66px; }
	:global(.srow + .srow) { border-top: 1px solid var(--line-soft); }
	.srow-icon { width: 32px; height: 32px; border-radius: var(--r-s); display: grid; place-items: center; background: var(--inner); color: var(--text-2); border: 1px solid transparent; }
	.srow-text { position: relative; }
	.srow-title { font-weight: 600; font-size: 14px; display: flex; align-items: center; gap: 8px; }
	.srow-title > :global(.ask) { margin-inline-start: -4px; }
	.srow-desc { font-size: 13px; color: var(--text-2); margin-top: 2px; line-height: 1.55; }
	.srow-desc:empty { display: none; }
	.srow-ctrl { display: flex; align-items: center; gap: 10px; }
	.srow-ctrl :global(.range-wrap) { width: 220px; }
	.srow-desc :global(.link-btn) { font-size: 13px; margin-top: 4px; }
	/* The text and the control are parts of the row itself. Only a row with a wide control has a line of its own for the two. */
	.srow-body { display: contents; }
	/* The first line is as tall as a row that is alone in its panel, so what opens under it does not move it. */
	.srow.beside-row { grid-template: minmax(38px, auto) / 32px minmax(0, 1fr); row-gap: 0; }
	.srow-below { grid-column: 2 / -1; min-width: 0; }
	.srow-below > :global(*) { margin-top: 12px; }
	.beside-row > .srow-body { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; min-width: 0; }
	.beside-row .srow-text { flex: 1 1 280px; min-width: 0; }
	.beside-row .srow-ctrl { max-width: 100%; }
	.srow.stack-row { grid-template-columns: 32px minmax(0, 1fr); }
	.srow.stack-row .srow-ctrl { grid-column: 2; }
	.srow.stack-row .srow-ctrl > :global(*) { flex: 1; }
	.srow-marks { flex: none; display: flex; align-items: center; gap: 4px; margin-block: -5px; }
	:is(.stack-row, .beside-row) .srow-marks { margin-inline-start: auto; }
	.srow-reload { flex: none; display: inline-grid; place-items: center; width: 20px; height: 20px; margin-inline-start: -6px; color: var(--text-2); cursor: help; visibility: hidden; opacity: 0; transition: opacity var(--m-fast), visibility var(--m-fast); }
	.srow-reload.on { visibility: visible; opacity: .8; }
	.srow-reload :global(svg.i) { width: 14px; height: 14px; }
	.says { display: grid; justify-items: end; align-items: center; }
	.says > * { grid-area: 1 / 1; }
	.srow-marks :global(:is(.saved, .back)) { visibility: hidden; opacity: 0; transition: opacity var(--m-fast), visibility var(--m-fast); }
	.srow-marks :global(.on) { visibility: visible; opacity: 1; }
	.saved { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 400; color: var(--success); white-space: nowrap; }
	.saved.bad { color: var(--danger); font-weight: 600; cursor: help; }
	.saved :global(svg.i) { width: 14px; height: 14px; }
	.srow-marks :global(.back) { color: var(--accent); }
</style>
