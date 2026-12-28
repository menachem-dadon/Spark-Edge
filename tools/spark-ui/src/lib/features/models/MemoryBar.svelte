<script lang="ts">
	import { tip } from '$lib/design-system/tip';
	import { formatBytes } from '$lib/format';
	import { useI18n } from '$lib/state/ui-scope';
	import { gib, memoryParts, type FitView } from './model-info';

	// One memory bar for the model row, the model page, the chat inspector and the agent window (wave UI-8.4).
	// The whole bar is the model; its parts say where it sits: the graphics card, memory, and the drive when needed.
	interface Props {
		fit: FitView;
		sizeBytes: number;
		memoryBytes: number;
		vramBytes?: number;
		large?: boolean;
		// line: the sentence under the bar. title: on hover only, where a row has no room for it.
		sentence?: 'line' | 'title';
		// grid: one line per part with its size (model page). row: the parts side by side.
		legend?: 'none' | 'grid' | 'row';
	}

	let { fit, sizeBytes, memoryBytes, vramBytes = 0, large = false, sentence = 'line', legend = 'none' }: Props = $props();
	const i18n = useI18n();

	const parts = $derived(memoryParts(fit, sizeBytes, memoryBytes, vramBytes));
	const size = (bytes: number) => formatBytes(i18n.locale, bytes);
	const text = $derived(
		parts.drive > 0
			? i18n.t('mem.fromDrive', { drive: size(parts.drive), size: size(sizeBytes) })
			: parts.usable > 0
				? i18n.t('mem.free', { free: size(parts.free), usable: size(parts.usable) })
				: ''
	);
	const items = $derived(
		[
			{ part: 'vram', css: 'vram', bytes: parts.vram, label: i18n.t('mem.vram') },
			{ part: 'ram', css: 'ram', bytes: parts.ram, label: i18n.t('mem.ram') },
			{ part: 'drive', css: 'ssd', bytes: parts.drive, label: i18n.t('mem.drive') }
		].filter((item) => item.bytes > 0)
	);
</script>

<div class="memory" data-memory-bar data-parts={items.map((item) => `${item.part}:${Math.round((item.bytes / Math.max(1, sizeBytes)) * 100)}`).join(' ')}>
	<div class={['tier', large && 'lg']} role="img" aria-label={[i18n.t('mem.title', { size: size(sizeBytes) }), ...items.map((item) => `${item.label} ${size(item.bytes)}`), text].filter(Boolean).join('. ')} {...tip(sentence === 'title' ? text : undefined)}>
		{#each items as item (item.part)}<span class={item.css} data-part={item.part} style:flex={gib(item.bytes)} {...tip(`${item.label}: ${size(item.bytes)}`)}></span>{/each}
	</div>
	{#if legend === 'grid'}
		<div class="legend" aria-hidden="true">
			{#each items as item (item.part)}<div><span class={['sw', item.css]}></span>{item.label}<span class="v">{size(item.bytes)}</span></div>{/each}
		</div>
	{:else if legend === 'row'}
		<div class="legend-row muted" aria-hidden="true">
			{#each items as item (item.part)}<span><span class={['sw', item.css]}></span>{item.label} {size(item.bytes)}</span>{/each}
		</div>
	{/if}
	{#if sentence === 'line' && text}<div class="mem-note muted" aria-hidden="true">{text}</div>{/if}
</div>

<style>
	.memory { min-width: 0; }
	.legend { display: grid; gap: 8px; margin-top: 14px; font-size: 13px; }
	.legend > div { display: flex; align-items: center; gap: 8px; }
	.legend .v { margin-inline-start: auto; font-variant-numeric: tabular-nums; color: var(--text-2); }
	.mem-note { font-size: 12.5px; margin-top: 6px; line-height: 1.5; }
</style>
