<script lang="ts" module>
	import type { IconName } from '$lib/design-system/icons';

	export interface Suggestion {
		id: string;
		name: string;
		// The short text at the end of the first line: a kind, or the words that call it.
		tag: string;
		keys?: boolean;
		detail: string;
	}

	// The row at the end that opens the place these come from.
	export interface SuggestFooter {
		icon: IconName;
		text: string;
	}
</script>

<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { unfold } from '$lib/design-system/motion';
	import { useI18n } from '$lib/state/ui-scope';

	// The list that opens above the message box after "/" or "@" (15.2). The focus stays in the box, which holds the keys.
	interface Props {
		id: string;
		title: string;
		items: Suggestion[];
		// None in a window that has no such place.
		footer?: SuggestFooter;
		// Shown instead of the rows when there are none.
		empty: string;
		selected: number;
		onChoose: (index: number) => void;
	}

	let { id, title, items, footer, empty, selected, onChoose }: Props = $props();
	const i18n = useI18n();
	let menu = $state<HTMLElement | null>(null);
	let list = $state<HTMLElement | null>(null);

	// The message box may stand in the middle of the screen (wave UI-15). When there is no room above it for all the rows, they
	// scroll. The gap under the menu, and the same one over it.
	const GAPS = 16;
	$effect(() => {
		const box = menu?.offsetParent;
		const column = menu?.closest('.composer-wrap')?.parentElement;
		if (!menu || !box || !column) return;
		const place = () => menu?.style.setProperty('max-height', `${Math.max(0, box.getBoundingClientRect().top - column.getBoundingClientRect().top - GAPS)}px`);
		place();
		const size = new ResizeObserver(place);
		size.observe(box);
		size.observe(column);
		return () => size.disconnect();
	});

	$effect(() => {
		list?.children[selected]?.scrollIntoView({ block: 'nearest' });
	});

	// Before the box loses the focus.
	function choose(event: MouseEvent, index: number) {
		event.preventDefault();
		onChoose(index);
	}
</script>

<div class="slash" bind:this={menu} transition:unfold>
	<div class="slash-head"><span>{title}</span><span>{i18n.t('slash.keys')}</span></div>
	{#if items.length === 0}<div class="slash-none" role="status">{empty}</div>{/if}
	<!-- Rows that scroll need a way in with the keyboard, but a press does not take the focus from the box. -->
	<div class="slash-list" role="listbox" tabindex="0" {id} aria-label={title} bind:this={list} onmousedown={(event) => event.preventDefault()}>
		{#each items as item, index (item.id)}
			<!-- svelte-ignore a11y_interactive_supports_focus -->
			<div class="slash-item" id="{id}-{index}" role="option" aria-selected={selected === index} onmousedown={(event) => choose(event, index)}>
				<span class="nm"><bdi>{item.name}</bdi></span>
				{#if item.keys}<kbd dir="auto">{item.tag}</kbd>{:else}<span class="tag">{item.tag}</span>{/if}
				<span class="pv"><bdi>{item.detail}</bdi></span>
			</div>
		{/each}
		{#if footer}
		<!-- svelte-ignore a11y_interactive_supports_focus -->
		<div class="slash-item lib" id="{id}-{items.length}" role="option" aria-selected={selected === items.length} onmousedown={(event) => choose(event, items.length)}><Icon name={footer.icon} /><span>{footer.text}</span></div>
		{/if}
	</div>
</div>

<style>
	.slash { display: flex; flex-direction: column; position: absolute; bottom: calc(100% + 8px); inset-inline: 0; z-index: 20; padding: 6px; background: var(--float); border: 1px solid transparent; border-radius: var(--r-m); box-shadow: var(--float-shadow); transform-origin: 50% 100%; }
	.slash-list { min-height: 0; overflow: auto; scrollbar-gutter: stable; }
	.slash-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 10px 6px; font-size: 12px; font-weight: 600; color: var(--text-2); }
	.slash-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 10px; align-items: center; width: 100%; padding: 8px 10px; border-radius: calc(var(--r-m) - 6px); text-align: start; cursor: pointer; }
	.slash-item[aria-selected="true"], .slash-item:hover { background: var(--fill); }
	.nm { font-weight: 600; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.pv { grid-column: 1 / -1; font-size: 12px; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	.pv:empty { display: none; }
	.slash-item.lib { grid-template-columns: auto minmax(0, 1fr); color: var(--accent); font-weight: 600; font-size: 13px; }
	.slash-item.lib :global(svg.i) { width: 16px; height: 16px; }
	.slash-none { padding: 10px; font-size: 13px; color: var(--text-2); }
</style>
