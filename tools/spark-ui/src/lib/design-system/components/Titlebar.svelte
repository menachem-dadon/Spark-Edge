<script lang="ts">
	import type { Snippet } from 'svelte';
	import { desktop } from '$lib/platform/desktop';
	import { useI18n } from '$lib/state/ui-scope';
	import BrandMark from './BrandMark.svelte';

	interface Props {
		// The middle of the bar, for example the command search.
		center?: Snippet;
		// Draw the window buttons. In the desktop window the page draws them, as the window has no frame.
		caption?: boolean;
	}

	let { center, caption = desktop.framed }: Props = $props();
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

	// The window has to know where the button is, and it marks the page with data-maximize-hover while the mouse is over it. It also has
	// to know where the mark is: the one of the start goes there, and until it arrives the window marks the page with data-mark-comes.
	let button = $state<HTMLButtonElement | null>(null);
	let mark = $state<HTMLElement | null>(null);
	$effect(() => {
		if (!button || !mark) return;
		// The buttons and the mark change sides with the language.
		void i18n.locale;
		const [node, sign] = [button, mark];
		const place = (part: HTMLElement) => {
			const { left, top, right, bottom } = part.getBoundingClientRect();
			return [left, top, right, bottom].map((edge) => Math.round(edge * devicePixelRatio)).join(',');
		};
		const tell = () => {
			desktop.send(`window:maximize-at:${place(node)}`);
			desktop.send(`window:mark-at:${place(sign)}`);
		};
		tell();
		const drawn = requestAnimationFrame(tell);
		addEventListener('resize', tell);
		return () => {
			cancelAnimationFrame(drawn);
			removeEventListener('resize', tell);
			desktop.send('window:maximize-at:none');
		};
	});
</script>

<header class="titlebar">
	<div class="tb-start">
		<span class="mark" bind:this={mark}><BrandMark size={24} /></span>
	</div>
	<div class="tb-center">{@render center?.()}</div>
	{#if caption}
		<div class="caption">
			<button type="button" class="cap-btn" aria-label={i18n.t('window.minimize')} onclick={() => desktop.send('window:minimize')}>
				<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5h10" /></svg>
			</button>
			<button type="button" class="cap-btn maximize" bind:this={button} aria-label={i18n.t(maximized ? 'window.restore' : 'window.maximize')} onclick={() => desktop.send('window:toggle-maximize')}>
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
	/* An open dialog turns off the clicks of the page. The title bar keeps them, so the window buttons always work
	   (wave UI-8.2); a dialog stays open when the title bar is clicked. */
	.titlebar { height: var(--title-h); background: var(--mica); display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; -webkit-app-region: drag; user-select: none; pointer-events: auto; }
	/* As wide as the rail under it, so the mark stands on one line with the buttons of the screens. */
	.tb-start { width: var(--rail-w); display: grid; place-items: center; }
	.mark { display: grid; }
	:global([data-mark-comes]) .mark { visibility: hidden; }
	.tb-center { -webkit-app-region: no-drag; }
	.caption { grid-column: 3; justify-self: end; display: flex; height: 100%; -webkit-app-region: no-drag; }
	.cap-btn { width: 46px; height: 100%; display: grid; place-items: center; color: var(--text); }
	.cap-btn svg { width: 10px; height: 10px; stroke: currentColor; stroke-width: 1; fill: none; }
	.cap-btn:hover, :global([data-maximize-hover]) .cap-btn.maximize { background: var(--fill); }
	.cap-btn.close:hover { background: var(--caption-close); color: var(--on-caption-close); }
</style>
