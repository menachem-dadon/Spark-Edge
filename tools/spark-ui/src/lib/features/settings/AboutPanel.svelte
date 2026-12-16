<script lang="ts">
	import { api } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import type { AboutInfo, UpdateStatus } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Hive from '$lib/design-system/components/Hive.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { moment } from '$lib/time';
	import LicensesSheet from './LicensesSheet.svelte';

	// Settings > About (12.6): the version of Spark Edge and of its built-in engine, the update check and the licenses.
	const i18n = useI18n();
	const live = useLive();
	const toast = useToast();
	const actions = useModelActions();
	let about = $state<AboutInfo | null>(null);
	let checking = $state(false);
	let checked = $state<UpdateStatus | null>(null);
	let licensesOpen = $state(false);

	// The daily check of the manager, or the one the user just asked for.
	const update = $derived(checked ?? live.application?.update_status ?? null);

	$effect(() => {
		api.getAbout().then(
			(value) => (about = value),
			() => (about = null)
		);
	});

	async function check() {
		if (checking) return;
		checking = true;
		try {
			checked = await api.checkUpdates();
			toast.show(checked.available ? i18n.t('about.newVersion', { version: checked.latest }) : i18n.t('about.upToDate'));
		} catch (reason) {
			toast.show(i18n.t('about.checkFailed', { error: errorText(describeError(reason, i18n.locale)) }), { tone: 'error' });
		} finally {
			checking = false;
		}
	}
</script>

<div class="spanel-inner" data-panel="about">
	<header class="spanel-head">
		<h2>{i18n.t('settings.about')}</h2>
	</header>
	<div class="card about-hero">
		<span class="logo-lg"><Hive rings={2} size={7.2} gap={1.3} lit="ambient" width={64} height={58} /></span>
		<div>
			<div class="name"><span class="spark-text">Spark Edge</span></div>
			<div class="muted">{i18n.t('about.tagline')}</div>
			<div class="kv">
				<div><span class="k">{i18n.t('about.version')}</span><bdi data-version>{about?.version ?? ''}</bdi></div>
				<div><span class="k">{i18n.t('about.engine')}</span><bdi>{about?.engine_commit.slice(0, 9) ?? ''}{about?.variant ? ` · ${about.variant.toUpperCase()}` : ''}</bdi></div>
			</div>
		</div>
	</div>
	<div class="actions">
		<Button icon="refresh" disabled={checking} onclick={() => void check()}>{checking ? i18n.t('about.checking') : i18n.t('about.check')}</Button>
		<Button variant="ghost" icon="file" onclick={() => (licensesOpen = true)}>{i18n.t('about.licenses')}</Button>
	</div>
	{#if update?.available}
		<div class="callout info found">
			<Icon name="sparkle" />
			<div class="grow">{i18n.t('about.available', { version: update.latest, current: update.current })}</div>
			{#if update.url}<Button size="sm" variant="primary" href={update.url}>{i18n.t('about.download')}</Button>{/if}
		</div>
	{:else if update?.checked_ms && !update.error}
		<p class="muted when">{i18n.t('about.checkedAt', { when: moment(i18n.locale, i18n.t, update.checked_ms) })}</p>
	{/if}
</div>
<LicensesSheet bind:open={licensesOpen} folder={about?.licenses ?? null} onReveal={(folder) => void actions.reveal(folder)} />

<style>
	.about-hero { display: flex; align-items: center; gap: 20px; padding: 24px; margin-top: 16px; }
	.logo-lg { width: 84px; height: 84px; border-radius: 22px; background: #0B1020; display: grid; place-items: center; box-shadow: inset 0 0 0 1px rgba(103, 232, 249, .35); flex: none; }
	.name { font: 600 24px var(--font-display); }
	.kv { margin-top: 12px; min-width: 320px; }
	.actions { display: flex; gap: 8px; margin-top: 16px; }
	.found { margin-top: 16px; }
	.when { margin: 12px 2px 0; font-size: 12.5px; }
</style>
