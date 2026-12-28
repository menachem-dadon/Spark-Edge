<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Level } from '$lib/state/preferences.svelte';
	import type { IconName } from '../icons';
	import type { SettingRowIds } from '../types';
	import Icon from './Icon.svelte';
	import LevelGate from './LevelGate.svelte';

	interface Props {
		title: string;
		description?: string;
		icon: IconName;
		// The lowest detail level that shows the row. The group title carries the level tag, not the row.
		min?: Level;
		// "stack" puts a wide control (a text area, a long field) under the text.
		layout?: 'inline' | 'stack';
		// Content after the description, for example a link button.
		extra?: Snippet;
		// Extra content in the title line, for example a warning chip.
		titleExtra?: Snippet;
		// The title is a path or code: monospace and always left to right.
		mono?: boolean;
		control: Snippet<[SettingRowIds]>;
	}

	let { title, description, icon, min = 'basic', layout = 'inline', extra, titleExtra, mono = false, control }: Props = $props();
	const uid = $props.id();
	const ids: SettingRowIds = $derived({ controlId: `${uid}-control`, titleId: `${uid}-title`, descId: description ? `${uid}-desc` : undefined });
</script>

<LevelGate {min}>
	<div class={['srow', layout === 'stack' && 'stack-row']}>
		<span class="srow-icon" aria-hidden="true"><Icon name={icon} /></span>
		<div>
			<div class="srow-title">{#if mono}<bdi class="mono-in" id={ids.titleId}>{title}</bdi>{:else}<span id={ids.titleId}>{title}</span>{/if}{@render titleExtra?.()}</div>
			{#if description}<div class="srow-desc" id={ids.descId}>{description}</div>{/if}
			{#if extra}<div class="srow-desc">{@render extra()}</div>{/if}
		</div>
		<div class="srow-ctrl">{@render control(ids)}</div>
	</div>
</LevelGate>

<style>
	.srow { display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 14px 18px; min-height: 66px; }
	:global(.srow + .srow) { border-top: 1px solid var(--line-soft); }
	.srow-icon { width: 32px; height: 32px; border-radius: var(--r-s); display: grid; place-items: center; background: var(--inner); color: var(--text-2); border: 1px solid transparent; }
	.srow-title { font-weight: 600; font-size: 14px; display: flex; align-items: center; gap: 8px; }
	.srow-desc { font-size: 13px; color: var(--text-2); margin-top: 2px; line-height: 1.55; }
	.srow-ctrl { display: flex; align-items: center; gap: 10px; }
	.srow-ctrl :global(.range-wrap) { width: 220px; }
	.srow-desc :global(.link-btn) { font-size: 13px; margin-top: 4px; }
	.srow.stack-row { grid-template-columns: 32px minmax(0, 1fr); }
	.srow.stack-row .srow-ctrl { grid-column: 2; }
	.srow.stack-row .srow-ctrl > :global(*) { flex: 1; }
</style>
