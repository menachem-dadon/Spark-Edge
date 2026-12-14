<script lang="ts">
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Range from '$lib/design-system/components/Range.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { gib, isLoaded, libraryFit, runtimeStatus, speedOf, type Fit } from '$lib/features/models/model-info';
	import { goto } from '$app/navigation';
	import { formatNumber } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import { engineDefaults, type ChatSettings } from './settings';

	// The settings of this conversation only (4.8): its model, its system prompt and its parameters, over the
	// defaults of Settings > Chat. "Default" removes what this conversation changed.
	interface Props {
		settings: ChatSettings;
		contextSize: number;
	}

	let { settings, contextSize }: Props = $props();
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();
	const uid = $props.id();
	const MAX_TOKENS = 8192;

	let system = $state('');
	let temperature = $state(0.8);
	let topP = $state(0.95);
	let maxTokens = $state(MAX_TOKENS);

	// The fields follow the conversation, and changes from the defaults or another window.
	$effect.pre(() => {
		system = settings.systemPrompt;
		temperature = settings.temperature ?? engineDefaults.temperature;
		topP = settings.top_p ?? engineDefaults.top_p;
		maxTokens = settings.max_tokens === null || settings.max_tokens <= 0 ? MAX_TOKENS : Math.min(MAX_TOKENS, settings.max_tokens);
	});

	const model = $derived(chat.model);
	const entry = $derived(live.library?.models.find((item) => item.id === model));
	const status = $derived(model ? runtimeStatus(live.models, model) : 'unloaded');
	const fit = $derived(entry ? libraryFit(entry, live.metrics?.memory?.total_bytes ?? 0) : null);
	const metrics = $derived(model ? live.metrics?.models[model] : undefined);
	const speed = $derived(speedOf(metrics));
	const last = $derived(chat.path.findLast((message) => message.role === 'assistant')?.timings);
	const used = $derived(last ? (last.prompt_n ?? 0) + (last.cache_n ?? 0) + (last.predicted_n ?? 0) : 0);
	const fitText: Record<Fit, 'model.fitOk' | 'model.fitTight' | 'model.fitSsd' | 'model.fitSlow'> = { ok: 'model.fitOk', tight: 'model.fitTight', ssd: 'model.fitSsd', slow: 'model.fitSlow' };
	const fitClass: Record<Fit, string> = { ok: 'fit-ok', tight: 'fit-tight', ssd: 'fit-ssd', slow: 'fit-tight' };
	const fitIcon = { ok: 'check', tight: 'alert', ssd: 'bolt', slow: 'alert' } as const;

	function tokens(value: number): string {
		return value >= 1000 ? `${formatNumber(i18n.locale, value / 1000)}K` : String(value);
	}

	async function reset() {
		await chat.resetConversationSettings();
		toast.show(i18n.t('chat.inspDefaultDone'));
	}
</script>

<aside class="inspector" aria-label={i18n.t('chat.inspector')} inert={!chat.inspectorOpen}>
	<div class="insp-inner">
		<div class="insp-head"><h2>{i18n.t('chat.inspector')}</h2><IconButton size="sm" icon="x" label={i18n.t('chat.inspectorClose')} onclick={() => (chat.inspectorOpen = false)} /></div>

		<div class="insp-section">
			<div class="insp-label">{i18n.t('chat.inspModel')}</div>
			<div class="insp-model">
				<div class="name"><bdi>{entry?.display_name ?? (model || i18n.t('chat.noModel'))}</bdi></div>
				{#if entry}
					<div class="meta">
						{#if entry.missing}
							<span class="pill pill-miss">{i18n.t('model.statusMissing')}</span>
						{:else if isLoaded(status)}
							<span class="pill pill-live"><span class="d"></span>{i18n.t('model.statusLoaded')}</span>
						{:else if status === 'loading'}
							<span class="pill pill-info"><span class="d"></span>{i18n.t('model.statusLoading')}</span>
						{:else}
							<span class="pill pill-off">{i18n.t('model.statusOff')}</span>
						{/if}
						{#if fit}<span class={['fit-label', fitClass[fit.fit]]}><Icon name={fitIcon[fit.fit]} />{i18n.t(fitText[fit.fit])}</span>{/if}
					</div>
					{#if fit}
						<div class="tier" aria-hidden="true">
							<span class="ram" style:flex={gib(fit.ramBytes)}></span>
							{#if fit.driveBytes > 0}<span class="ssd" style:flex={gib(fit.driveBytes)}></span>{/if}
							{#if fit.freeBytes > 0}<span style:flex={gib(fit.freeBytes)}></span>{/if}
						</div>
					{/if}
					<div class="to-model"><LinkButton iconEnd="next" onclick={() => void goto(`#/models/${encodeURIComponent(entry.id)}`)}>{i18n.t('chat.toModelPage')}</LinkButton></div>
				{/if}
			</div>
		</div>

		<div class="insp-section">
			<label class="insp-label" for="{uid}-system">{i18n.t('chat.inspSystem')}</label>
			<textarea class="field" id="{uid}-system" bind:value={system} placeholder={i18n.t('chat.inspSystemPlaceholder')} onchange={() => void chat.setConversationSettings({ systemPrompt: system })}></textarea>
		</div>

		<div class="insp-section stack">
			<div class="insp-label flat">{i18n.t('chat.inspParams')}<LinkButton onclick={() => void reset()}>{i18n.t('chat.inspDefault')}</LinkButton></div>
			<Range label={i18n.t('chat.temperature')} min={0} max={2} step={0.05} bind:value={temperature} format={(value) => formatNumber(i18n.locale, value, 2)} onchange={() => void chat.setConversationSettings({ temperature })} />
			<LevelGate min="advanced">
				<Range label={i18n.t('chat.topP')} min={0} max={1} step={0.05} bind:value={topP} format={(value) => formatNumber(i18n.locale, value, 2)} onchange={() => void chat.setConversationSettings({ top_p: topP })} />
				<Range
					label={i18n.t('chat.maxTokens')}
					min={0}
					max={MAX_TOKENS}
					step={256}
					unlimitedAt={MAX_TOKENS}
					unlimitedLabel={i18n.t('chat.unlimited')}
					bind:value={maxTokens}
					onchange={() => void chat.setConversationSettings({ max_tokens: maxTokens >= MAX_TOKENS || maxTokens <= 0 ? null : maxTokens })}
				/>
			</LevelGate>
		</div>

		<LevelGate min="advanced">
			<div class="insp-section">
				<div class="insp-label">{i18n.t('chat.engineNow')}</div>
				<div class="stat-grid">
					<div class="stat"><div class="k">{i18n.t('chat.statSpeed')}</div><div class="v">{speed ? formatNumber(i18n.locale, speed) : i18n.t('chat.statNone')} <small>{i18n.t('chat.statSpeedUnit')}</small></div></div>
					<div class="stat"><div class="k">{i18n.t('chat.statExperts')}</div><div class="v">{metrics?.paging ? Math.round(metrics.paging.cache_hit_rate * 100) : i18n.t('chat.statNone')}<small>%</small></div></div>
					<div class="stat"><div class="k">{i18n.t('chat.statDrive')}</div><div class="v">{metrics?.drive_bytes_per_second !== undefined ? formatNumber(i18n.locale, metrics.drive_bytes_per_second / 1024 / 1024, 0) : i18n.t('chat.statNone')} <small>{'MB/s'}</small></div></div>
					<div class="stat">
						<div class="k">{i18n.t('chat.statContext')}</div>
						<div class="v">{used ? tokens(used) : i18n.t('chat.statNone')} <small>/ {contextSize ? tokens(contextSize) : i18n.t('chat.statNone')}</small></div>
						<div class="ctx-bar" aria-hidden="true"><i style:width="{contextSize ? Math.min(100, (used / contextSize) * 100) : 0}%"></i></div>
					</div>
				</div>
			</div>
		</LevelGate>
	</div>
</aside>

<style>
	.inspector { background: var(--layer); border-inline-start: 1px solid var(--border); overflow-x: hidden; overflow-y: auto; min-width: 0; }
	.insp-inner { width: var(--insp-w); padding: 12px 18px 28px; }
	.insp-head { display: flex; align-items: center; justify-content: space-between; height: 40px; margin-bottom: 4px; }
	.insp-head h2 { font-size: 14px; margin: 0; }
	.insp-section { padding: 16px 0; border-bottom: 1px solid var(--border); }
	.insp-section:last-child { border-bottom: 0; }
	.insp-label { display: flex; align-items: center; justify-content: space-between; font-size: 12px; font-weight: 600; color: var(--text-2); margin-bottom: 10px; }
	.insp-label.flat { margin: 0; }
	.insp-model { display: grid; gap: 10px; }
	.insp-model .name { font-weight: 600; font-size: 14px; }
	.insp-model .meta { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: var(--text-2); }
	.to-model { display: flex; }
	.stack { display: grid; gap: 14px; }
	.field { width: 100%; min-height: 88px; padding: 10px 12px; line-height: 1.6; resize: vertical; border-radius: var(--r-control); border: 1px solid var(--control-border); background: var(--surface); transition: border-color var(--m-fast), box-shadow var(--m-fast); }
	.field:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
	.field::placeholder { color: var(--text-2); }
	.stat-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
	.stat { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; }
	.stat .k { font-size: 11.5px; color: var(--text-2); }
	.stat .v { font-size: 17px; font-weight: 600; font-variant-numeric: tabular-nums; margin-top: 2px; }
	.stat .v small { font-size: 11.5px; font-weight: 400; color: var(--text-2); }
	.ctx-bar { height: 4px; border-radius: 999px; background: var(--surface-2); margin-top: 6px; overflow: hidden; }
	.ctx-bar i { display: block; height: 100%; background: var(--accent); border-radius: inherit; }
</style>
