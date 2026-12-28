<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { slidingMark } from '$lib/design-system/mark.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { loadNow } from './ahead';
	import { visibleAreas, type AreaId } from './areas';
	import type { Level } from '$lib/state/preferences.svelte';

	interface Props {
		current: AreaId | null;
		level: Level;
		// The conversation that was open in this window, so the rail goes back to it. Without one, a new conversation.
		chatHref: string;
	}

	let { current, level, chatHref }: Props = $props();
	const i18n = useI18n();
	let box = $state<HTMLElement | null>(null);
	slidingMark(() => box, () => current, '[aria-current]');
	const shown = $derived(visibleAreas(level));
	const main = $derived(shown.filter((item) => item.id !== 'settings'));
	const settings = $derived(shown.find((item) => item.id === 'settings'));

	// The pointer brings a screen before the press (app.html), and so does the focus of the keyboard.
	function focused(event: FocusEvent) {
		const href = (event.target as Element).closest('a')?.getAttribute('href');
		if (href) loadNow([href]);
	}
</script>

<nav class="rail" aria-label={i18n.t('nav.main')} bind:this={box} onfocusin={focused}>
	{#each main as item (item.id)}
		<a class="nav-item" href={item.id === 'chat' ? chatHref : item.href} data-area={item.id} aria-current={current === item.id ? 'page' : undefined}><Icon name={item.icon} /><span>{i18n.t(item.label)}</span></a>
	{/each}
	<div class="rail-spacer"></div>
	{#if settings}
		<a class="nav-item" href={settings.href} data-area={settings.id} aria-current={current === settings.id ? 'page' : undefined}><Icon name={settings.icon} /><span>{i18n.t(settings.label)}</span></a>
	{/if}
</nav>

<style>
	.rail { grid-row: 2; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 6px 0 10px; background: var(--chrome); overflow-y: auto; }
	.nav-item { position: relative; width: 64px; height: 56px; border-radius: var(--r-s); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; color: var(--text-2); font-size: 12px; text-decoration: none; transition: background var(--m-fast) var(--ease), color var(--m-fast) var(--ease); }
	.nav-item :global(svg.i) { width: 22px; height: 22px; }
	.nav-item:hover { background: var(--fill-hover); color: var(--text); }
	.nav-item[aria-current='page'] { background: var(--fill); color: var(--text); font-weight: 600; }
	.nav-item[aria-current='page'] :global(svg.i) { color: var(--accent); }
	.nav-item[aria-current='page']::before { content: ''; position: absolute; inset-inline-start: 0; top: 50%; width: 3px; height: 18px; translate: 0 -50%; border-radius: 3px; background: var(--accent); }
	.rail-spacer { flex: 1; }
	/* A short window (200% zoom): smaller items, and the rail scrolls when they still do not fit. */
	@media (max-height: 560px) { .nav-item { height: 44px; gap: 1px; font-size: 12px; } .nav-item :global(svg.i) { width: 20px; height: 20px; } }
</style>
