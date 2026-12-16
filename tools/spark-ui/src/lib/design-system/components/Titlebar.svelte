<script lang="ts">
	import type { Snippet } from 'svelte';
	import { desktop } from '$lib/platform/desktop';
	import { useI18n } from '$lib/state/ui-scope';
	import Hive from './Hive.svelte';
	import Icon from './Icon.svelte';

	interface Props {
		// Where the user is, for example the page name. Screen readers hear it from the page title, after each move.
		crumb?: string;
		// The middle of the bar, for example the command search.
		center?: Snippet;
		// Draw the window buttons. In the desktop window the page draws them, as the window has no frame.
		caption?: boolean;
	}

	let { crumb, center, caption = desktop.framed }: Props = $props();
	const i18n = useI18n();
	let maximized = $state(false);

	// The window marks the page with data-maximized when it fills the screen.
	$effect(() => {
		const root = document.documentElement;
		const read = () => (maximized = root.dataset.maximized === 'true');
		read();
		const observer = new MutationObserver(read);
		observer.observe(root, { attributes: true, attributeFilter: ['data-maximized'] });
		return () => observer.disconnect();
	});
</script>

<header class="titlebar">
	<div class="tb-start">
		<span class="logo-mark" aria-hidden="true"><Hive rings={1} size={3.1} gap={0.55} lit="all" width={18} height={18} logo /></span>
		<span class="brand-name">Spark Edge</span>
		{#if crumb}<span class="crumb"><Icon name="next" flip /><span>{crumb}</span></span>{/if}
	</div>
	<div class="tb-center">{@render center?.()}</div>
	{#if caption}
		<div class="caption">
			<button type="button" class="cap-btn" aria-label={i18n.t('window.minimize')} onclick={() => desktop.send('window:minimize')}>
				<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5h10" /></svg>
			</button>
			<button type="button" class="cap-btn" aria-label={i18n.t(maximized ? 'window.restore' : 'window.maximize')} onclick={() => desktop.send('window:toggle-maximize')}>
				{#if maximized}
					<svg viewBox="0 0 10 10" aria-hidden="true"><rect x=".5" y="2.5" width="7" height="7" rx="1.5" /><path d="M2.5 2.5V2a1.5 1.5 0 0 1 1.5-1.5H8A1.5 1.5 0 0 1 9.5 2v4A1.5 1.5 0 0 1 8 7.5h-.5" /></svg>
				{:else}
					<svg viewBox="0 0 10 10" aria-hidden="true"><rect x=".5" y=".5" width="9" height="9" rx="1.5" /></svg>
				{/if}
			</button>
			<button type="button" class="cap-btn close" aria-label={i18n.t('window.close')} onclick={() => desktop.send('window:close')}>
				<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0 0l10 10M10 0L0 10" /></svg>
			</button>
		</div>
	{/if}
</header>

<style>
	/* An open sheet or dialog turns off the clicks of the page. The title bar keeps them, so the window buttons always work
	   (wave UI-8.2); a sheet stays open when the title bar is clicked. */
	.titlebar { height: var(--title-h); background: var(--mica); display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; -webkit-app-region: drag; user-select: none; pointer-events: auto; }
	.tb-start { display: flex; align-items: center; gap: 10px; padding-inline-start: 18px; min-width: 0; }
	.tb-center { -webkit-app-region: no-drag; }
	.logo-mark { width: 22px; height: 22px; border-radius: 7px; background: var(--logo-bg); display: grid; place-items: center; box-shadow: inset 0 0 0 1px var(--logo-ring); flex: none; }
	.brand-name { font-weight: 600; font-size: 13px; white-space: nowrap; flex: none; }
	.crumb { display: flex; align-items: center; gap: 6px; color: var(--text-2); font-size: 13px; min-width: 0; }
	.crumb :global(svg) { width: 14px; height: 14px; flex: none; }
	.crumb span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.caption { grid-column: 3; justify-self: end; display: flex; height: 100%; -webkit-app-region: no-drag; }
	.cap-btn { width: 46px; height: 100%; display: grid; place-items: center; color: var(--text); }
	.cap-btn svg { width: 10px; height: 10px; stroke: currentColor; stroke-width: 1; fill: none; }
	.cap-btn:hover { background: var(--fill); }
	.cap-btn.close:hover { background: var(--caption-close); color: var(--on-caption-close); }
</style>
