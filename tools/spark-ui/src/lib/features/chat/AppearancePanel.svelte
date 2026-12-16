<script lang="ts">
	import Range from '$lib/design-system/components/Range.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import TextArea from '$lib/design-system/components/TextArea.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { describeError, errorText } from '$lib/api/errors';
	import { saveAppearance } from '$lib/features/settings/save';
	import { CUSTOM_CSS_LIMIT, readAppearance, readingWidths, type Appearance, type ModelNameOptions, type ReadingWidth } from '$lib/state/appearance';
	import { useLive } from '$lib/state/live.svelte';
	import { themeChoices, usePreferences, type ThemeChoice } from '$lib/state/preferences.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';

	// Settings > Appearance (2.1, 2.4 to 2.8). Every change applies at once, in every open window.
	const chat = useChat();
	const live = useLive();
	const prefs = usePreferences();
	const i18n = useI18n();
	const toast = useToast();

	const appearance = $derived(readAppearance(live.ui?.values.appearance));
	// The slider and the text box keep their own value while the user works on them.
	let scale = $state(100);
	let css = $state('');
	let switchKey = $state(0);
	$effect(() => {
		scale = appearance.textScale;
	});
	$effect(() => {
		css = appearance.customCss;
	});

	const themeLabel: Record<ThemeChoice, 'theme.light' | 'theme.dark' | 'theme.system'> = { light: 'theme.light', dark: 'theme.dark', system: 'theme.system' };
	const widthLabel: Record<ReadingWidth, 'ap.narrow' | 'ap.normal' | 'ap.wide'> = { 640: 'ap.narrow', 760: 'ap.normal', 920: 'ap.wide' };
	const nameChoices: { key: keyof ModelNameOptions; label: 'ap.nameVendor' | 'ap.nameCaps' | 'ap.nameQuant' | 'ap.nameQuantPicker' | 'ap.nameOrg' | 'ap.nameTags' | 'ap.nameFull' }[] = [
		{ key: 'vendor', label: 'ap.nameVendor' },
		{ key: 'capabilities', label: 'ap.nameCaps' },
		{ key: 'quant', label: 'ap.nameQuant' },
		{ key: 'quantOnPicker', label: 'ap.nameQuantPicker' },
		{ key: 'org', label: 'ap.nameOrg' },
		{ key: 'allTags', label: 'ap.nameTags' },
		{ key: 'fullName', label: 'ap.nameFull' }
	];

	function failed(reason: unknown) {
		toast.show(i18n.t('settings.saveFailed', { error: errorText(describeError(reason, i18n.locale)) }), { tone: 'error' });
		switchKey++;
	}

	async function save(patch: Partial<Omit<Appearance, 'names'>> & { names?: Partial<ModelNameOptions> }) {
		try {
			await saveAppearance(live, patch);
		} catch (reason) {
			failed(reason);
		}
	}

	async function setTheme(value: ThemeChoice) {
		if (!(await prefs.setTheme(value))) toast.show(i18n.t('cmd.themeSaveFailed'), { tone: 'error' });
	}

	async function tabs(value: boolean) {
		try {
			await chat.saveDefaults({ tabs: value });
		} catch (reason) {
			failed(reason);
		}
	}
</script>

<div class="spanel-inner" data-panel="appearance">
	<header class="spanel-head">
		<h2>{i18n.t('settings.appearance')}</h2>
		<div class="page-sub">{i18n.t('ap.sub')}</div>
	</header>

	<SettingGroup title={i18n.t('ap.theme')}>
		<SettingRow icon="sun" title={i18n.t('ap.themeRow')} description={i18n.t('ap.themeDesc')}>
			{#snippet control(ids)}
				<Segmented
					labelledby={ids.titleId}
					describedby={ids.descId}
					value={prefs.theme}
					onchange={(value) => void setTheme(value)}
					options={themeChoices.map((value) => ({ value, label: i18n.t(themeLabel[value]), icon: value === 'light' ? 'sun' : value === 'dark' ? 'moon' : undefined }))}
				/>
			{/snippet}
		</SettingRow>
		{#key switchKey}
			<SettingRow icon="layers" title={i18n.t('ap.mica')} description={i18n.t('ap.micaDesc')}>
				{#snippet control(ids)}
					<Switch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={appearance.mica} onchange={(event) => void save({ mica: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
		{/key}
	</SettingGroup>

	<SettingGroup title={i18n.t('ap.reading')}>
		<SettingRow icon="lines" title={i18n.t('ap.scale')} description={i18n.t('ap.scaleDesc')}>
			{#snippet control()}
				<Range min={90} max={130} step={5} unit="%" bind:value={scale} aria-label={i18n.t('ap.scale')} onchange={() => void save({ textScale: scale })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="sidebar" title={i18n.t('ap.width')} description={i18n.t('ap.widthDesc')}>
			{#snippet control(ids)}
				<Segmented labelledby={ids.titleId} describedby={ids.descId} value={String(appearance.readingWidth)} onchange={(value) => void save({ readingWidth: Number(value) as ReadingWidth })} options={readingWidths.map((value) => ({ value: String(value), label: i18n.t(widthLabel[value]) }))} />
			{/snippet}
		</SettingRow>
		{#key switchKey}
			<SettingRow icon="activity" title={i18n.t('ap.motion')} description={i18n.t('ap.motionDesc')}>
				{#snippet control(ids)}
					<Switch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={appearance.reduceMotion} onchange={(event) => void save({ reduceMotion: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
		{/key}
	</SettingGroup>

	<SettingGroup title={i18n.t('ap.layout')}>
		{#key switchKey}
			<SettingRow icon="sidebar" title={i18n.t('ap.sidebar')} description={i18n.t('ap.sidebarDesc')}>
				{#snippet control(ids)}
					<Switch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={appearance.sidebarPinned} onchange={(event) => void save({ sidebarPinned: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
			<SettingRow icon="columns" min="advanced" title={i18n.t('ap.tabs')} description={i18n.t('ap.tabsDesc')}>
				{#snippet control(ids)}
					<Switch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={chat.defaults.tabs} onchange={(event) => void tabs(event.currentTarget.checked)} />
				{/snippet}
			</SettingRow>
		{/key}
	</SettingGroup>

	<SettingGroup title={i18n.t('ap.names')} min="advanced">
		<SettingRow icon="models" layout="stack" title={i18n.t('ap.namesRow')} description={i18n.t('ap.namesDesc')}>
			{#snippet control()}
				{#key switchKey}
					<div class="check-grid">
						{#each nameChoices as choice (choice.key)}
							<label class="check"><input type="checkbox" checked={appearance.names[choice.key]} onchange={(event) => void save({ names: { [choice.key]: event.currentTarget.checked } })} />{i18n.t(choice.label)}</label>
						{/each}
					</div>
				{/key}
			{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('ap.developer')} min="developer">
		<SettingRow icon="code" layout="stack" title={i18n.t('ap.css')} description={i18n.t('ap.cssDesc')}>
			{#snippet control(ids)}
				<TextArea mono id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} spellcheck={false} maxlength={CUSTOM_CSS_LIMIT} placeholder={i18n.t('ap.cssPlaceholder')} bind:value={css} onchange={() => void save({ customCss: css })} />
			{/snippet}
		</SettingRow>
	</SettingGroup>
</div>
