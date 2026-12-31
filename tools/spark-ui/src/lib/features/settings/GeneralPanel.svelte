<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { describeError, errorText } from '$lib/api/errors';
	import type { ApplicationPatch } from '$lib/api/client';
	import { forChat } from '$lib/features/models/model-info';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { localeInfo, locales, type Locale } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import { levels, usePreferences, type Level } from '$lib/state/preferences.svelte';
	import '$lib/i18n/messages/he-help';
	import { useRowMarks } from '$lib/state/row-marks.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import { saveApplication } from './save';

	// Settings > General: language, detail level and how Spark Edge behaves on the computer (1.4, 2.2, 2.3, 12.1 to 12.5, 12.7, 15.12, 15.24).
	const i18n = useI18n();
	const explain = useExplain();
	const live = useLive();
	const prefs = usePreferences();
	const shell = useShell();
	const toast = useToast();
	// A refused change puts the switches back to the saved values.
	let switchKey = $state(0);

	const app = $derived(live.application);
	const levelLabels: Record<Level, 'level.basic' | 'level.advanced' | 'level.developer'> = { basic: 'level.basic', advanced: 'level.advanced', developer: 'level.developer' };
	const models = $derived((live.library?.models ?? []).filter((model) => model.available && forChat(model)));
	const modelOptions = $derived([
		{ value: '', label: i18n.t('general.defaultModelAuto') },
		...models.map((model) => ({ value: model.id, label: model.display_name }))
	]);

	// Few programs use these. A shortcut that was chosen outside this list stays in it.
	const quickKeys = $derived(app?.quick_ask_keys ?? '');
	const quickOptions = $derived([
		{ value: '', label: i18n.t('general.quickAskOff') },
		...[...new Set(['Ctrl+Shift+Space', 'Ctrl+Alt+Space', 'Ctrl+Alt+Q', 'Ctrl+Alt+S', quickKeys])].filter(Boolean).map((value) => ({ value, label: value }))
	]);

	// The same values as a new installation (default_application in tools/sparkmoe/sparkmoe.cpp).
	const usual = { level: 'basic' as Level, launch_at_login: false, background_mode: true, default_model: '', power_saving_on_battery: false, notifications: true, quick_ask_keys: 'Ctrl+Shift+Space' };
	const marks = useRowMarks<typeof usual>(() => app && { ...app, level: prefs.level }, () => usual, ({ level, ...patch }) => (level ? setLevel(level) : save(patch)));

	async function save(patch: Omit<ApplicationPatch, 'revision'>) {
		try {
			await saveApplication(live, patch);
			marks.saved(patch);
		} catch (reason) {
			marks.failed(patch, i18n.t('settings.saveFailed', { error: errorText(describeError(reason, i18n.locale)) }));
			switchKey++;
		}
	}

	async function setLocale(value: Locale) {
		if (!(await prefs.setLocale(value))) toast.show(i18n.t('prefs.localeSaveFailed'), { tone: 'error' });
	}

	async function setLevel(value: Level) {
		if (await prefs.setLevel(value)) marks.saved({ level: value });
		else marks.failed({ level: value }, i18n.t('general.levelSaveFailed'));
	}
</script>

<div class="spanel-inner" data-panel="general">
	<header class="spanel-head">
		<h2>{i18n.t('settings.general')}</h2>
	</header>

	<SettingGroup title={i18n.t('general.interface')}>
		<SettingRow icon="lang" title={i18n.t('general.language')} {...explain('general.languageDesc')}>
			{#snippet control({ titleId, descId })}
				<Select options={locales.map((value) => ({ value, label: localeInfo[value].selfName }))} value={prefs.locale} aria-labelledby={titleId} aria-describedby={descId} onchange={(value) => void setLocale(value)} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="gauge" title={i18n.t('general.level')} {...explain('general.levelDesc')} {...marks.row('level')}>
			{#snippet control({ titleId, descId })}
				<Segmented options={levels.map((value) => ({ value, label: i18n.t(levelLabels[value]) }))} value={prefs.level} labelledby={titleId} describedby={descId} onchange={(value) => void setLevel(value)} />
			{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('general.computer')}>
		{#key switchKey}
			<SettingRow icon="power" title={i18n.t('general.startup')} {...explain('general.startupDesc')} {...marks.row('launch_at_login')}>
				{#snippet control({ titleId, descId })}
					<Switch checked={app?.launch_at_login ?? false} disabled={!app} aria-labelledby={titleId} aria-describedby={descId} onchange={(event) => void save({ launch_at_login: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
			<SettingRow icon="server" title={i18n.t('general.background')} {...explain('general.backgroundDesc')} {...marks.row('background_mode')}>
				{#snippet control({ titleId, descId })}
					<Switch checked={app?.background_mode ?? true} disabled={!app} aria-labelledby={titleId} aria-describedby={descId} onchange={(event) => void save({ background_mode: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
			<SettingRow icon="models" title={i18n.t('general.defaultModel')} {...explain('general.defaultModelDesc')} {...marks.row('default_model')}>
				{#snippet control({ titleId, descId })}
					<Select options={modelOptions} value={app?.default_model ?? ''} disabled={!app} aria-labelledby={titleId} aria-describedby={descId} onchange={(value) => void save({ default_model: value })} />
				{/snippet}
			</SettingRow>
			<SettingRow icon="battery" title={i18n.t('general.battery')} description={i18n.t('general.batteryDesc')} {...marks.row('power_saving_on_battery')}>
				{#snippet control({ titleId, descId })}
					<Switch checked={app?.power_saving_on_battery ?? false} disabled={!app} aria-labelledby={titleId} aria-describedby={descId} onchange={(event) => void save({ power_saving_on_battery: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
		{/key}
		<SettingRow icon="hex" title={i18n.t('general.onboarding')} {...explain('general.onboardingDesc')}>
			{#snippet control({ titleId })}<Button size="sm" aria-describedby={titleId} onclick={() => (shell.onboardingOpen = true)}>{i18n.t('general.onboardingAgain')}</Button>{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('general.windows')}>
		{#key switchKey}
			<SettingRow icon="bell" title={i18n.t('general.notifications')} {...explain('general.notificationsDesc')} {...marks.row('notifications')}>
				{#snippet control({ titleId, descId })}
					<Switch checked={app?.notifications ?? true} disabled={!app} aria-labelledby={titleId} aria-describedby={descId} onchange={(event) => void save({ notifications: event.currentTarget.checked })} />
				{/snippet}
			</SettingRow>
			<SettingRow icon="keyboard" title={i18n.t('general.quickAsk')} {...explain('general.quickAskDesc')} {...marks.row('quick_ask_keys')}>
				{#snippet extra()}
					<span role="status">
						{#if app?.quick_ask_state === 'taken'}<span class="problem"><Icon name="alert" />{i18n.t('general.quickAskTaken')}</span>
						{:else if app?.quick_ask_state === 'unavailable'}<span class="problem"><Icon name="alert" />{i18n.t('general.quickAskUnavailable')}</span>{/if}
					</span>
				{/snippet}
				{#snippet control({ titleId, descId })}
					<Select options={quickOptions} value={quickKeys} disabled={!app} aria-labelledby={titleId} aria-describedby={descId} onchange={(value) => void save({ quick_ask_keys: value })} />
				{/snippet}
			</SettingRow>
		{/key}
	</SettingGroup>
</div>

<style>
	.problem { display: flex; align-items: center; gap: 6px; margin-top: 4px; color: var(--text); }
	.problem :global(svg.i) { width: 15px; height: 15px; color: var(--warning); }
</style>
