<script lang="ts">
	import type { Component } from 'svelte';
	import BackLink from '$lib/design-system/components/BackLink.svelte';
	import Page from '$lib/design-system/components/Page.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import type { Theme } from '$lib/design-system/tokens';
	import { localeInfo, locales, type Locale, type MessageKey } from '$lib/i18n';
	import { levels, themeChoices, usePreferences, type Level, type ThemeChoice } from '$lib/state/preferences.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import GalleryFrame from './GalleryFrame.svelte';
	import MotionLab from './MotionLab.svelte';
	import ButtonsDemo from './demos/ButtonsDemo.svelte';
	import FieldsDemo from './demos/FieldsDemo.svelte';
	import PageDemo from './demos/PageDemo.svelte';
	import LevelsDemo from './demos/LevelsDemo.svelte';
	import MenusDemo from './demos/MenusDemo.svelte';
	import RowsDemo from './demos/RowsDemo.svelte';
	import SegmentedDemo from './demos/SegmentedDemo.svelte';
	import DialogDemo from './demos/DialogDemo.svelte';
	import SignatureDemo from './demos/SignatureDemo.svelte';
	import SwitchDemo from './demos/SwitchDemo.svelte';
	import ToastDemo from './demos/ToastDemo.svelte';
	import TokensDemo from './demos/TokensDemo.svelte';

	// The address the gallery was opened from, for its back arrow.
	let { back }: { back: string } = $props();

	const i18n = useI18n();
	const prefs = usePreferences();
	const toast = useToast();

	interface Section {
		id: string;
		title: MessageKey;
		description: MessageKey;
		demo: Component;
		tall?: boolean;
		wide?: boolean;
	}

	const sections: Section[] = [
		{ id: 'buttons', title: 'gallery.buttons', description: 'gallery.buttonsDesc', demo: ButtonsDemo },
		{ id: 'switch', title: 'gallery.switches', description: 'gallery.switchesDesc', demo: SwitchDemo },
		{ id: 'segmented', title: 'gallery.segmented', description: 'gallery.segmentedDesc', demo: SegmentedDemo },
		{ id: 'fields', title: 'gallery.fields', description: 'gallery.fieldsDesc', demo: FieldsDemo },
		{ id: 'rows', title: 'gallery.rows', description: 'gallery.rowsDesc', demo: RowsDemo, wide: true },
		{ id: 'dialog', title: 'gallery.dialogs', description: 'gallery.dialogsDesc', demo: DialogDemo, tall: true },
		{ id: 'menus', title: 'gallery.menus', description: 'gallery.menusDesc', demo: MenusDemo, tall: true },
		{ id: 'page', title: 'gallery.page', description: 'gallery.pageDesc', demo: PageDemo, tall: true },
		{ id: 'toast', title: 'gallery.toasts', description: 'gallery.toastsDesc', demo: ToastDemo },
		{ id: 'levels', title: 'gallery.levels', description: 'gallery.levelsDesc', demo: LevelsDemo },
		{ id: 'signature', title: 'gallery.signature', description: 'gallery.signatureDesc', demo: SignatureDemo, wide: true },
		{ id: 'tokens', title: 'gallery.tokens', description: 'gallery.tokensDesc', demo: TokensDemo, wide: true }
	];

	const frames: { theme: Theme; locale: Locale }[] = [
		{ theme: 'light', locale: 'he' },
		{ theme: 'light', locale: 'en' },
		{ theme: 'dark', locale: 'he' },
		{ theme: 'dark', locale: 'en' }
	];

	const themeLabel: Record<ThemeChoice, MessageKey> = { light: 'theme.light', dark: 'theme.dark', system: 'theme.system' };
	const levelLabel: Record<Level, MessageKey> = { basic: 'level.basic', advanced: 'level.advanced', developer: 'level.developer' };

	async function changeLocale(value: Locale) {
		if (!(await prefs.setLocale(value))) toast.show(i18n.t('prefs.localeSaveFailed'));
	}
</script>

<Page>
	{#snippet head()}
		<header class="page-head">
			<BackLink href={back} label={i18n.t('chat.goBack')} />
			<div class="grow">
				<h1 class="page-title">{i18n.t('gallery.title')}</h1>
				<p class="page-sub">{i18n.t('gallery.sub')}</p>
			</div>
		</header>
		<nav class="toc" aria-label={i18n.t('gallery.sections')}>
			{#each [{ id: 'motion', title: 'gallery.motion' } as const, ...sections] as section (section.id)}<a href="#{section.id}" onclick={(event) => { event.preventDefault(); document.getElementById(section.id)?.scrollIntoView({ block: 'start' }); }}>{i18n.t(section.title)}</a>{/each}
		</nav>
	{/snippet}
	<SettingGroup title={i18n.t('gallery.display')}>
		<SettingRow icon="lang" title={i18n.t('gallery.language')} description={i18n.t('gallery.languageDesc')}>
			{#snippet control({ titleId, descId })}
				<!-- Each language is named in its own language, so it can be found from either interface. -->
				<Segmented labelledby={titleId} describedby={descId} value={prefs.locale} onchange={changeLocale} options={locales.map((value) => ({ value, label: localeInfo[value].selfName }))} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="sun" title={i18n.t('gallery.theme')} description={i18n.t('gallery.themeDesc')}>
			{#snippet control({ titleId, descId })}
				<Segmented labelledby={titleId} describedby={descId} value={prefs.theme} onchange={(value) => prefs.setTheme(value)} options={themeChoices.map((value) => ({ value, label: i18n.t(themeLabel[value]) }))} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="gauge" title={i18n.t('gallery.level')} description={i18n.t('gallery.levelDesc')}>
			{#snippet control({ titleId, descId })}
				<Segmented labelledby={titleId} describedby={descId} value={prefs.level} onchange={(value) => prefs.setLevel(value)} options={levels.map((value) => ({ value, label: i18n.t(levelLabel[value]) }))} />
			{/snippet}
		</SettingRow>
	</SettingGroup>

	<section class="gsec" id="motion" aria-labelledby="motion-title">
		<h2 class="section-title" id="motion-title">{i18n.t('gallery.motion')}</h2>
		<p class="section-desc">{i18n.t('gallery.motionDesc')}</p>
		<MotionLab />
	</section>

	{#each sections as section (section.id)}
		<section class="gsec" id={section.id} aria-labelledby="{section.id}-title">
			<h2 class="section-title" id="{section.id}-title">{i18n.t(section.title)}</h2>
			<p class="section-desc">{i18n.t(section.description)}</p>
			<div class={['frames', section.wide && 'wide']}>
				{#each frames as frame (`${frame.theme}-${frame.locale}`)}
					<GalleryFrame theme={frame.theme} locale={frame.locale} demo={section.demo} tall={section.tall} />
				{/each}
			</div>
		</section>
	{/each}
</Page>

<style>
	.page-head { align-items: flex-start; gap: 12px; }
	.grow { flex: 1; min-width: 0; }
	.page-title { font: 600 var(--fs-title)/1.25 var(--font-display); margin: 0; }
	.page-sub { color: var(--text-2); margin: 6px 0 0; line-height: 1.6; }
	.toc { display: flex; flex-wrap: wrap; gap: 6px; margin: 14px 0 10px; }
	.toc a { font-size: 13px; color: var(--text); text-decoration: none; padding: 4px 10px; border-radius: 999px; --corner: round; background: var(--surface); border: 1px solid var(--border); }
	.toc a:hover { background: var(--fill-hover); }
	.gsec { scroll-margin-top: 12px; }
	.section-title { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 600; margin: 26px 2px 4px; }
	.section-desc { font-size: 13px; color: var(--text-2); margin: 0 2px 12px; line-height: 1.55; }
	.frames { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
	.frames.wide { grid-template-columns: minmax(0, 1fr); }
</style>
