<script lang="ts">
	import type { Component } from 'svelte';
	import ToastHost from '$lib/design-system/components/ToastHost.svelte';
	import { provideToaster } from '$lib/design-system/toast.svelte';
	import type { Theme } from '$lib/design-system/tokens';
	import { localeInfo, type Locale } from '$lib/i18n';
	import { usePreferences } from '$lib/state/preferences.svelte';
	import { setUiScope, useI18n } from '$lib/state/ui-scope';

	// Shows one demo in a fixed theme and language. Dialogs, menus and toasts stay inside the frame.
	interface Props {
		theme: Theme;
		locale: Locale;
		demo: Component;
		// Room for a dialog or a menu to open.
		tall?: boolean;
	}

	let { theme, locale, demo: Demo, tall = false }: Props = $props();
	const page = useI18n();
	const prefs = usePreferences();
	let portal = $state<HTMLElement | undefined>();

	setUiScope({
		get locale() {
			return locale;
		},
		get dir() {
			return localeInfo[locale].dir;
		},
		get theme() {
			return theme;
		},
		get level() {
			return prefs.level;
		},
		get portal() {
			return portal;
		}
	});
	const toaster = provideToaster();
	const caption = $derived(page.t('gallery.frame', { theme: page.t(theme === 'dark' ? 'theme.dark' : 'theme.light'), language: page.t(locale === 'he' ? 'language.he' : 'language.en') }));
</script>

<div class="frame-wrap">
	<div class="frame-label">{caption}</div>
	<div class={['frame', tall && 'tall']} data-theme={theme} dir={localeInfo[locale].dir} lang={localeInfo[locale].tag} data-frame="{theme}-{locale}">
		<div class="stage"><Demo /></div>
		<ToastHost {toaster} />
		<div class="portal" bind:this={portal}></div>
	</div>
</div>

<style>
	.frame-wrap { display: grid; gap: 6px; min-width: 0; }
	.frame-label { font-size: 12px; color: var(--text-2); padding-inline: 2px; }
	/* The transform makes the frame the box for fixed overlays, so a dialog covers the frame and not the page. */
	.frame { position: relative; transform: translate(0); overflow: hidden; min-height: 180px; border: 1px solid var(--border); border-radius: var(--r-card); background: var(--layer); color: var(--text); font: var(--fs-control)/1.5 var(--font); --strip-h: 0px; }
	.frame.tall { min-height: 460px; }
	.stage { padding: 18px; }
</style>
