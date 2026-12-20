<script lang="ts">
	import { tick } from 'svelte';
	import ConfirmDialog from '$lib/design-system/components/ConfirmDialog.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Range from '$lib/design-system/components/Range.svelte';
	import { isMoe, speedOf } from '$lib/features/models/model-info';
	import { formatNumber } from '$lib/format';
	import type { MessageKey } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n, useLevel } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import type { ModelDefaults } from './engine';
	import OptionalNumber from './OptionalNumber.svelte';
	import { parseCustom } from './request';
	import { engineDefaults, type ChatSettings, type ConversationKey } from './settings';

	// The settings of this conversation only (4.8, 8.3.11): its model, its system prompt and its parameters, over the
	// defaults of Settings > Chat. "Default" removes what this conversation changed. A parameter nobody set shows the
	// value the model recommends, from the engine.
	interface Props {
		settings: ChatSettings;
		contextSize: number;
		defaults?: ModelDefaults;
		covering: boolean;
	}

	let { settings, contextSize, defaults = {}, covering }: Props = $props();
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const level = useLevel();
	const uid = $props.id();
	const MAX_TOKENS = 8192;

	let system = $state('');
	let temperature = $state(0.8);
	let topP = $state(0.95);
	let maxTokens = $state(MAX_TOKENS);
	let stop = $state('');
	let schema = $state('');
	let schemaBad = $state(false);
	let resetOpen = $state(false);
	let systemField = $state<HTMLTextAreaElement | null>(null);
	let resetFields = $state<readonly { key: ConversationKey; label: MessageKey }[]>([]);
	let resetTarget: string | undefined;

	type Default = keyof ModelDefaults;
	const fallback = (key: Default): number => defaults[key] ?? engineDefaults[key];

	// The fields follow the conversation, and changes from the defaults or another window.
	$effect.pre(() => {
		system = settings.systemPrompt;
		temperature = settings.temperature ?? fallback('temperature');
		topP = settings.top_p ?? fallback('top_p');
		maxTokens = settings.max_tokens === null || settings.max_tokens <= 0 ? MAX_TOKENS : Math.min(MAX_TOKENS, settings.max_tokens);
		stop = settings.stop;
		schema = settings.json_schema;
	});
	$effect(() => {
		void chat.current?.id;
		schemaBad = false;
		resetOpen = false;
	});

	// A saved numeric limit from the previous field remains in effect until the slider is changed.
	const maxTokensEndLabel = $derived(settings.max_tokens !== null && settings.max_tokens >= MAX_TOKENS
		? formatNumber(i18n.locale, settings.max_tokens)
		: i18n.t('chat.unlimited'));
	const shown = (value: number) => formatNumber(i18n.locale, value, 2);
	const numbers: { key: Default | 'seed'; label: 'chat.topK' | 'chat.minP' | 'chat.repeatPenalty' | 'chat.presencePenalty' | 'chat.frequencyPenalty' | 'chat.seed'; min: number; max: number; decimal: boolean }[] = [
		{ key: 'top_k', label: 'chat.topK', min: 0, max: 1000, decimal: false },
		{ key: 'min_p', label: 'chat.minP', min: 0, max: 1, decimal: true },
		{ key: 'repeat_penalty', label: 'chat.repeatPenalty', min: 0, max: 10, decimal: true },
		{ key: 'presence_penalty', label: 'chat.presencePenalty', min: -10, max: 10, decimal: true },
		{ key: 'frequency_penalty', label: 'chat.frequencyPenalty', min: -10, max: 10, decimal: true },
		{ key: 'seed', label: 'chat.seed', min: -1, max: 4_294_967_295, decimal: false }
	];
	const hint = (key: Default | 'seed') => (key === 'seed' ? i18n.t('cs.none') : formatNumber(i18n.locale, fallback(key), key === 'top_k' ? 0 : 2));
	const overrides = $derived(chat.current?.settings ?? chat.draft.settings);
	const changed = $derived.by(() => {
		const fields: { key: ConversationKey; label: MessageKey }[] = [
			{ key: 'systemPrompt', label: 'chat.inspSystem' },
			{ key: 'temperature', label: 'chat.temperature' }
		];
		if (level.atLeast('advanced')) fields.push({ key: 'max_tokens', label: 'chat.maxTokens' }, { key: 'top_p', label: 'chat.topP' }, ...numbers, { key: 'stop', label: 'chat.stopStrings' });
		if (level.atLeast('developer')) fields.push({ key: 'json_schema', label: 'chat.jsonSchema' });
		return fields.filter(({ key }) => Object.hasOwn(overrides, key));
	});
	const source = (key: 'systemPrompt' | 'max_tokens' | 'temperature'): MessageKey => {
		if (key === 'temperature' && settings.temperature === null) return defaults.temperature === undefined ? 'chat.inspGlobalSource' : 'chat.inspModelSource';
		return Object.hasOwn(overrides, key) ? 'chat.inspChatSource' : 'chat.inspGlobalSource';
	};

	function saveSchema() {
		const text = schema.trim();
		schemaBad = text !== '' && parseCustom(text) === null;
		if (!schemaBad) void chat.setConversationSettings({ json_schema: text });
	}

	const model = $derived(chat.model);
	const entry = $derived(live.library?.models.find((item) => item.id === model));
	const metrics = $derived(model ? live.metrics?.models[model] : undefined);
	// The experts and the drive show only for a model made of experts (MoE) (8.3.14).
	const moe = $derived(entry !== undefined && isMoe(entry));
	const speed = $derived(speedOf(metrics));
	const running = $derived(chat.current ? chat.running[chat.current.id] : undefined);
	const last = $derived(chat.path.findLast((message) => message.role === 'assistant' && message.timings !== undefined)?.timings);
	const used = $derived(last ? (last.prompt_n ?? 0) + (last.cache_n ?? 0) + (last.predicted_n ?? 0) : 0);

	function tokens(value: number): string {
		return value >= 1000 ? `${formatNumber(i18n.locale, value / 1000)}K` : String(value);
	}

	function askReset() {
		resetTarget = chat.current?.id;
		resetFields = changed;
		resetOpen = true;
	}

	async function reset() {
		if (chat.current?.id !== resetTarget) return;
		const saved = chat.resetConversationSettings(resetFields.map(({ key }) => key));
		schemaBad = false;
		await tick();
		if (chat.inspectorOpen && document.activeElement === document.body) systemField?.focus({ preventScroll: true });
		await saved;
	}
</script>

<aside class="inspector" role={covering && chat.inspectorOpen ? 'dialog' : undefined} aria-modal={covering && chat.inspectorOpen ? true : undefined} aria-label={i18n.t('chat.inspector')} inert={!chat.inspectorOpen}>
	<div class="insp-inner">
		<div class="insp-head"><h2>{i18n.t('chat.inspector')}</h2><IconButton size="sm" icon="x" label={i18n.t('chat.inspectorClose')} onclick={() => (chat.inspectorOpen = false)} /></div>

		<div class="insp-section insp-model">
			{#if entry}
				<a class="model-link" href="#/models/{encodeURIComponent(entry.id)}"><bdi>{entry.display_name}</bdi><Icon name="next" flip /></a>
			{:else}
				<bdi class="model-link">{model || i18n.t('chat.noModel')}</bdi>
			{/if}
			<div class="ctx-row"><span>{i18n.t('chat.statContext')}</span><bdi>{last ? tokens(used) : i18n.t('chat.statNone')} / {contextSize ? tokens(contextSize) : i18n.t('chat.statNone')}</bdi></div>
			<div class="ctx-row">
				<span>{changed.length ? i18n.t('chat.inspChanges', { count: changed.length }) : i18n.t('chat.inspNoChanges')}</span>
				{#if changed.length}<LinkButton onclick={askReset}>{i18n.t('chat.inspDefault')}</LinkButton>{/if}
			</div>
			<a class="panel-link" href="#/settings/chat">{i18n.t('chat.inspGlobalLink')}</a>
		</div>

		<div class="insp-section stack">
			<h3 class="insp-label flat">{i18n.t('chat.inspInstructions')}</h3>
			<div class="param-block">
				<div class="ctx-row"><label class="pname" for="{uid}-system">{i18n.t('chat.inspSystem')}</label><span id="{uid}-system-source">{i18n.t(source('systemPrompt'))}</span></div>
				<textarea class="field" id="{uid}-system" aria-describedby="{uid}-system-source" bind:this={systemField} bind:value={system} placeholder={i18n.t('chat.inspSystemPlaceholder')} onchange={() => void chat.setConversationSettings({ systemPrompt: system })}></textarea>
			</div>
			<LevelGate min="advanced">
				<div class="param-block">
					<Range
						label={i18n.t('chat.maxTokens')}
						min={0}
						max={MAX_TOKENS}
						step={256}
						unlimitedAt={MAX_TOKENS}
						unlimitedLabel={maxTokensEndLabel}
						bind:value={maxTokens}
						aria-describedby="{uid}-length-source"
						onchange={() => void chat.setConversationSettings({ max_tokens: maxTokens >= MAX_TOKENS || maxTokens <= 0 ? null : maxTokens })}
					/>
					<span class="hint source" id="{uid}-length-source">{i18n.t(source('max_tokens'))}</span>
				</div>
			</LevelGate>
			<div class="param-block">
				<Range label={i18n.t('chat.temperature')} min={0} max={2} step={0.05} bind:value={temperature} format={shown} aria-describedby="{uid}-temperature-source" onchange={() => void chat.setConversationSettings({ temperature })} />
				<span class="hint source" id="{uid}-temperature-source">{i18n.t(source('temperature'))}</span>
			</div>
		</div>

		<LevelGate min="advanced">
			<details class="insp-section">
				<summary class="insp-label flat">{i18n.t('chat.inspSampling')}<Icon name="down" /></summary>
				<div class="stack detail-body">
					<Range label={i18n.t('chat.topP')} min={0} max={1} step={0.05} bind:value={topP} format={(value) => settings.top_p === null ? i18n.t('chat.modelDefaultValue', { value: shown(value) }) : shown(value)} onchange={() => void chat.setConversationSettings({ top_p: topP })} />
					<div class="params">
						{#each numbers as item (item.key)}
							<div class="param">
								<span class="pname" id="{uid}-{item.key}">{i18n.t(item.label)}</span>
								<OptionalNumber value={settings[item.key]} placeholder={hint(item.key)} min={item.min} max={item.max} decimal={item.decimal} labelledby="{uid}-{item.key}" describedby="{uid}-empty" onCommit={(value) => void chat.setConversationSettings({ [item.key]: value })} />
							</div>
						{/each}
					</div>
					<p class="hint" id="{uid}-empty">{i18n.t('chat.emptyIsModel')}</p>
					<div class="param-block">
						<label class="pname" for="{uid}-stop">{i18n.t('chat.stopStrings')}</label>
						<textarea class="field mono short" id="{uid}-stop" aria-describedby="{uid}-stop-hint" spellcheck="false" bind:value={stop} onchange={() => void chat.setConversationSettings({ stop })}></textarea>
						<p class="hint" id="{uid}-stop-hint">{i18n.t('chat.stopHint')}</p>
					</div>
					<LevelGate min="developer">
						<div class="param-block">
							<label class="pname" for="{uid}-schema">{i18n.t('chat.jsonSchema')}</label>
							<textarea class={['field', 'mono', schemaBad && 'bad']} id="{uid}-schema" aria-describedby="{uid}-schema-hint" aria-invalid={schemaBad} spellcheck="false" placeholder={'{"type": "object"}'} bind:value={schema} onchange={saveSchema}></textarea>
							<p class={['hint', schemaBad && 'error']} id="{uid}-schema-hint" role={schemaBad ? 'alert' : undefined}>{i18n.t(schemaBad ? 'chat.jsonSchemaBad' : 'chat.jsonSchemaHint')}</p>
						</div>
					</LevelGate>
				</div>
			</details>

			<details class="insp-section">
				<summary class="insp-label flat">{i18n.t('chat.inspPerformance')}<Icon name="down" /></summary>
				<div class="stack detail-body">
					<div class="stat-grid">
						{#if running?.phase !== 'writing'}
							<div class="stat"><div class="k">{i18n.t('chat.statSpeed')}</div><div class="v">{speed ? formatNumber(i18n.locale, speed) : i18n.t('chat.statNone')} <small>{i18n.t('chat.statSpeedUnit')}</small></div></div>
						{/if}
						{#if moe}
							<div class="stat"><div class="k">{i18n.t('chat.statExperts')}</div><div class="v">{metrics?.paging ? Math.round(metrics.paging.cache_hit_rate * 100) : i18n.t('chat.statNone')}<small>%</small></div></div>
							<div class="stat"><div class="k">{i18n.t('chat.statDrive')}</div><div class="v">{metrics?.drive_bytes_per_second !== undefined ? formatNumber(i18n.locale, metrics.drive_bytes_per_second / 1024 / 1024, 0) : i18n.t('chat.statNone')} <small>{'MB/s'}</small></div></div>
						{/if}
					</div>
					<a class="panel-link" href="#/activity">{i18n.t('nav.activity')}</a>
					{#if entry}<a class="panel-link" href="#/models/{encodeURIComponent(entry.id)}">{i18n.t('chat.toModelPage')}</a>{/if}
				</div>
			</details>
		</LevelGate>
	</div>
</aside>

<ConfirmDialog bind:open={resetOpen} title={i18n.t('chat.inspResetTitle')} confirm={i18n.t('chat.inspResetConfirm')} onConfirm={() => void reset()}>
	<p>{i18n.t('chat.inspResetText')}</p>
	<ul>{#each resetFields as { key, label } (key)}<li>{i18n.t(label)}</li>{/each}</ul>
</ConfirmDialog>

<style>
	.inspector { background: var(--layer); border-inline-start: 1px solid var(--border); overflow-x: hidden; overflow-y: auto; min-width: 0; }
	.insp-inner { width: var(--insp-w); padding: 12px 18px 28px; }
	/* Over the conversation the panel has its own width: the content takes it, so the close button is never cut. */
	@media (max-width: 1180px) { .insp-inner { width: auto; } }
	/* The close button stays in sight while the settings scroll. */
	.insp-head { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; justify-content: space-between; height: 40px; margin: -12px -18px 4px; padding: 12px 18px 0; box-sizing: content-box; background: var(--layer); }
	.insp-head h2 { font-size: 14px; margin: 0; }
	.insp-section { padding: 16px 0; border-bottom: 1px solid var(--border); }
	.insp-section:last-child { border-bottom: 0; }
	.insp-label { display: flex; align-items: center; justify-content: space-between; font-size: 12px; font-weight: 600; color: var(--text-2); margin-bottom: 10px; }
	.insp-label.flat { margin: 0; }
	.insp-model { display: grid; gap: 10px; }
	.model-link { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; font-size: 14px; overflow-wrap: anywhere; }
	.model-link :global(svg) { width: 14px; height: 14px; }
	a.model-link, .panel-link { color: var(--accent); text-decoration: none; }
	a.model-link:hover, .panel-link:hover { text-decoration: underline; }
	.panel-link { justify-self: start; font-size: 12.5px; font-weight: 600; }
	summary { list-style: none; cursor: pointer; }
	summary::-webkit-details-marker { display: none; }
	summary :global(svg) { width: 14px; height: 14px; }
	details[open] > summary :global(svg) { rotate: 180deg; }
	.detail-body { padding-block-start: 14px; }
	.stack { display: grid; gap: 14px; }
	.field { width: 100%; min-height: 88px; padding: 10px 12px; line-height: 1.6; resize: vertical; border-radius: var(--r-control); border: 1px solid var(--control-border); background: var(--surface); transition: border-color var(--m-fast), box-shadow var(--m-fast); }
	.field:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
	.field::placeholder { color: var(--text-2); }
	.field.mono { font-family: var(--font-mono); font-size: 12.5px; direction: ltr; text-align: start; }
	.field.short { min-height: 60px; }
	.field.bad { border-color: var(--danger); }
	/* Two parameters on a row; each has its name above its box. */
	.params { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 12px; }
	.param { display: grid; gap: 4px; align-content: start; }
	.param :global(input) { width: 100%; }
	.pname { font-size: 12.5px; color: var(--text); }
	.param-block { display: grid; gap: 6px; }
	.hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--text-2); }
	.hint.error { color: var(--danger); }
	.ctx-row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; font-size: 12px; color: var(--text-2); font-variant-numeric: tabular-nums; }
	.source { justify-self: end; }
	.stat-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
	.stat { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; }
	.stat .k { font-size: 11.5px; color: var(--text-2); }
	.stat .v { font-size: 17px; font-weight: 600; font-variant-numeric: tabular-nums; margin-top: 2px; }
	.stat .v small { font-size: 11.5px; font-weight: 400; color: var(--text-2); }
</style>
