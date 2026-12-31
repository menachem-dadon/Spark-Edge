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
	import { appearanceDefaults, CUSTOM_CSS_LIMIT, readAppearance, readingWidths, type Appearance, type ModelNameOptions, type ReadingWidth } from '$lib/state/appearance';
	import { useLive } from '$lib/state/live.svelte';
	import { themeChoices, usePreferences, type ThemeChoice } from '$lib/state/preferences.svelte';
	import '$lib/i18n/messages/he-help';
	import { useRowMarks } from '$lib/state/row-marks.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import { chatDefaults } from './settings';

	// Settings > Appearance (2.1, 2.4 to 2.8). Every change applies at once, in every open window.
	const chat = useChat();
	const live = useLive();
	const prefs = usePreferences();
	const i18n = useI18n();
	const explain = useExplain();
	const toast = useToast();

	const appearance = $derived(readAppearance(live.ui?.values.appearance));
	// The slider and the text box keep their own value while the user works on them, also when another setting is saved.
	const keptScale = $derived(appearance.textScale);
	const keptCss = $derived(appearance.customCss);
	let scale = $derived(keptScale);
	let css = $derived(keptCss);
	let switchKey = $state(0);

	const themeLabel: Record<ThemeChoice, 'theme.light' | 'theme.dark' | 'theme.system'> = { light: 'theme.light', dark: 'theme.dark', system: 'theme.system' };
	const widthLabel: Record<ReadingWidth, 'ap.narrow' | 'ap.normal' | 'ap.wide'> = { 640: 'ap.narrow', 760: 'ap.normal', 920: 'ap.wide' };
	const nameChoices: { key: keyof ModelNameOptions; label: 'ap.nameVendor' | 'ap.nameCaps' | 'ap.nameQuant' | 'ap.nameOrg' | 'ap.nameTags' | 'ap.nameFull' }[] = [
		{ key: 'vendor', label: 'ap.nameVendor' },
		{ key: 'capabilities', label: 'ap.nameCaps' },
		{ key: 'quant', label: 'ap.nameQuant' },
		{ key: 'org', label: 'ap.nameOrg' },
		{ key: 'allTags', label: 'ap.nameTags' },
		{ key: 'fullName', label: 'ap.nameFull' }
	];

	type Values = Appearance & { theme: ThemeChoice; tabs: boolean };
	const marks = useRowMarks<Values>(
		() => ({ ...appearance, theme: prefs.theme, tabs: chat.defaults.tabs }),
		() => ({ ...appearanceDefaults, theme: 'system', tabs: chatDefaults.tabs }),
		({ theme, tabs: bar, ...patch }) => (theme ? setTheme(theme) : bar !== undefined ? tabs(bar) : save(patch))
	);

	function failed(patch: Partial<Values>, reason: unknown) {
		marks.failed(patch, i18n.t('settings.saveFailed', { error: errorText(describeError(reason, i18n.locale)) }));
		switchKey++;
	}

	async function save(patch: Partial<Omit<Appearance, 'names'>> & { names?: Partial<ModelNameOptions> }) {
		try {
			await saveAppearance(live, patch);
			marks.saved(patch as Partial<Values>);
		} catch (reason) {
			failed(patch as Partial<Values>, reason);
		}
	}

	async function setTheme(value: ThemeChoice) {
		if (await prefs.setTheme(value)) marks.saved({ theme: value });
		else marks.failed({ theme: value }, i18n.t('cmd.themeSaveFailed'));
	}

	async function tabs(value: boolean) {
		try {
			await chat.saveDefaults({ tabs: value });
			marks.saved({ tabs: value });
		} catch (reason) {
			failed({ tabs: value }, reason);
		}
	}
</script>

<div class="spanel-inner" data-panel="appearance">
	<header class="spanel-head">
		<h2>{i18n.t('settings.appearance')}</h2>
	</header>

	<SettingGroup title={i18n.t('ap.theme')}>
		<SettingRow icon="sun" title={i18n.t('ap.themeRow')} {...explain('ap.themeDesc')} {...marks.row('theme')}>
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
			<SettingRow icon="layers" title={i18n.t('ap.mica')} {...explain('ap.micaDesc')} {...marks.row('mica')}>
				{#snippet control(ids)}
					<Switch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={appearance.mica} onchange={(event) => void save({ mica: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
		{/key}
	</SettingGroup>

	<SettingGroup title={i18n.t('ap.reading')}>
		<SettingRow icon="lines" title={i18n.t('ap.scale')} {...explain('ap.scaleDesc')} {...marks.row('textScale')}>
			{#snippet control()}
				<Range min={90} max={130} step={5} unit="%" bind:value={scale} aria-label={i18n.t('ap.scale')} onchange={() => void save({ textScale: scale })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="sidebar" title={i18n.t('ap.width')} {...explain('ap.widthDesc')} {...marks.row('readingWidth')}>
			{#snippet control(ids)}
				<Segmented labelledby={ids.titleId} describedby={ids.descId} value={String(appearance.readingWidth)} onchange={(value) => void save({ readingWidth: Number(value) as ReadingWidth })} options={readingWidths.map((value) => ({ value: String(value), label: i18n.t(widthLabel[value]) }))} />
			{/snippet}
		</SettingRow>
		{#key switchKey}
			<SettingRow icon="activity" title={i18n.t('ap.motion')} {...explain('ap.motionDesc')} {...marks.row('reduceMotion')}>
				{#snippet control(ids)}
					<Switch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={appearance.reduceMotion} onchange={(event) => void save({ reduceMotion: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
		{/key}
	</SettingGroup>

	<SettingGroup title={i18n.t('ap.layout')} min="advanced">
		{#key switchKey}
			<SettingRow icon="columns" title={i18n.t('ap.tabs')} {...explain('ap.tabsDesc')} {...marks.row('tabs')}>
				{#snippet control(ids)}
					<Switch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={chat.defaults.tabs} onchange={(event) => void tabs(event.currentTarget.checked)} />
				{/snippet}
			</SettingRow>
		{/key}
	</SettingGroup>

	<SettingGroup title={i18n.t('ap.names')} min="advanced">
		<SettingRow icon="models" layout="stack" title={i18n.t('ap.namesRow')} {...explain('ap.namesDesc')} {...marks.row('names')}>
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
		<SettingRow icon="code" layout="stack" title={i18n.t('ap.css')} {...explain('ap.cssDesc')} {...marks.row('customCss')}>
			{#snippet control(ids)}
				<TextArea mono id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} spellcheck={false} maxlength={CUSTOM_CSS_LIMIT} placeholder={i18n.t('ap.cssPlaceholder')} bind:value={css} onchange={() => void save({ customCss: css })} />
			{/snippet}
		</SettingRow>
	</SettingGroup>
</div>
