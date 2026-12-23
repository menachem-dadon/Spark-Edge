<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Range from '$lib/design-system/components/Range.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import TextArea from '$lib/design-system/components/TextArea.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { describeError, errorText } from '$lib/api/errors';
	import NumberInput from '$lib/features/models/NumberInput.svelte';
	import { formatNumber } from '$lib/format';
	import type { MessageKey } from '$lib/i18n';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import OptionalNumber from './OptionalNumber.svelte';
	import { parseCustom } from './request';
	import { chatDefaults, defaultSamplers, engineDefaults, type ChatSettings, type ReasoningChoice, type StatsMode } from './settings';
	import { SUMMARY_PROMPT } from './compaction';
	import { TITLE_TEMPLATE } from './title';
	import { budgetLevels, timeKeys, tokenKeys } from './reasoning';

	// Settings > Chat (4.1 to 4.7): the defaults of every new chat. A value equal to the default is not stored,
	// and an empty number means the engine decides (its value shows faded in the box).
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();
	const s = $derived(chat.defaults);
	let saved = $state(false);
	let savedTimer: ReturnType<typeof setTimeout> | undefined;
	let system = $state('');
	let samplers = $state('');
	let custom = $state('');
	let customBad = $state(false);
	let template = $state('');
	let summary = $state('');
	let temperature = $state(0.8);
	let topP = $state(0.95);
	let stop = $state('');

	$effect.pre(() => {
		system = s.systemPrompt;
		stop = s.stop;
		samplers = s.samplers;
		custom = s.customJson;
		template = s.titleTemplate;
		summary = s.compactPrompt;
		temperature = s.temperature ?? engineDefaults.temperature;
		topP = s.top_p ?? engineDefaults.top_p;
	});

	async function save(patch: Partial<ChatSettings>) {
		try {
			await chat.saveDefaults(patch);
			saved = true;
			clearTimeout(savedTimer);
			savedTimer = setTimeout(() => (saved = false), 1800);
		} catch (reason) {
			toast.show(errorText(describeError(reason, i18n.locale)), { tone: 'error' });
		}
	}

	function saveCustom() {
		const text = custom.trim();
		if (text && !parseCustom(text)) {
			customBad = true;
			return;
		}
		customBad = false;
		void save({ customJson: text });
	}

	const reasoningText: Record<ReasoningChoice, MessageKey> = { model: 'chat.reasonModel', off: 'chat.reasonOff', low: 'chat.reasonLow', medium: 'chat.reasonMedium', high: 'chat.reasonHigh', max: 'chat.reasonMax' };
	const reasoningOptions = $derived([...new Set(['model', 'off', ...budgetLevels, 'minimal', 'xhigh', s.reasoning])].map((value) => ({ value, label: reasoningText[value] ? i18n.t(reasoningText[value]) : value })));
	const budgetFields = $derived(s.reasoningUnit === 'tokens' ? tokenKeys : timeKeys);
	const budgetUnits = $derived([
		{ value: 'tokens' as const, label: i18n.t('cs.reasonTokenUnit') },
		{ value: 'time' as const, label: i18n.t('cs.reasonTimeUnit') }
	]);
	const imageOptions = $derived(['0', '1', '2', '4'].map((value) => ({ value, label: value === '0' ? i18n.t('cs.imageByModel') : i18n.t('cs.megapixels', { count: Number(value) }) })));
	const statsOptions = $derived<{ value: StatsMode; label: string }[]>([
		{ value: 'hidden', label: i18n.t('cs.statsHidden') },
		{ value: 'short', label: i18n.t('cs.statsShort') },
		{ value: 'full', label: i18n.t('cs.statsFull') }
	]);
	const titleOptions = $derived<{ value: ChatSettings['titleMode']; label: string }[]>([
		{ value: 'first-line', label: i18n.t('cs.titleFirstLine') },
		{ value: 'helper', label: i18n.t('cs.titleHelper') }
	]);
	const sendOptions: { value: ChatSettings['sendKey']; label: string }[] = [
		{ value: 'enter', label: 'Enter' },
		{ value: 'ctrl-enter', label: 'Ctrl+Enter' }
	];
	const fixed = (value: number, digits = 2) => formatNumber(i18n.locale, value, digits);
	const engine = (key: keyof typeof engineDefaults) => String(engineDefaults[key]);
</script>

{#snippet toggle(key: 'autoCompact' | 'backend_sampling' | 'pdfAsImage' | 'liveMarkdown' | 'copyTextAsPlain' | 'showThinking' | 'statsOnAll' | 'autoScroll' | 'fullHeight' | 'userMarkdown' | 'continueButton' | 'thinkingMarkdown' | 'showSystem' | 'rawOutput' | 'preEncode' | 'excludeReasoning' | 'rawSwitch', ids: { controlId: string; titleId: string; descId: string | undefined })}
	<Switch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={s[key]} onchange={(event) => void save({ [key]: event.currentTarget.checked })} />
{/snippet}

{#snippet field(key: keyof typeof engineDefaults, label: MessageKey, min: number, max: number, decimal: boolean)}
	<label class="mf"><span>{i18n.t(label)}</span><OptionalNumber value={s[key]} placeholder={engine(key)} {min} {max} {decimal} onCommit={(value) => void save({ [key]: value })} /></label>
{/snippet}

<div class="spanel-inner" data-panel="chat">
	<header class="spanel-head">
		<div class="head"><h2>{i18n.t('settings.chat')}</h2><span class="saved" role="status">{#if saved}<Icon name="check" />{i18n.t('cs.saved')}{/if}</span></div>
		<div class="page-sub">{i18n.t('cs.sub')}</div>
	</header>

	<SettingGroup title={i18n.t('cs.newChat')}>
		<SettingRow icon="edit" layout="stack" title={i18n.t('cs.system')} description={i18n.t('cs.systemDesc')}>
			{#snippet control(ids)}
				<textarea class="field" id={ids.controlId} aria-label={i18n.t('cs.systemLabel')} aria-describedby={ids.descId} bind:value={system} onchange={() => void save({ systemPrompt: system })}></textarea>
			{/snippet}
		</SettingRow>
		<SettingRow icon="brain" title={i18n.t('cs.reasoning')} description={i18n.t('cs.reasoningDesc')}>
			{#snippet control(ids)}
				<Select id={ids.controlId} aria-label={i18n.t('cs.reasoningLabel')} aria-describedby={ids.descId} options={reasoningOptions} value={s.reasoning} onchange={(value) => void save({ reasoning: value })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="brain" min="advanced" title={i18n.t('cs.reasonUnit')}>
			{#snippet control({ titleId })}
				<Select options={budgetUnits} value={s.reasoningUnit} aria-labelledby={titleId} onchange={(value) => void save({ reasoningUnit: value })} />
			{/snippet}
		</SettingRow>
		{#each budgetLevels as level (level)}
			{@const key = budgetFields[level]}
			<SettingRow icon="brain" min="advanced" title={i18n.t(reasoningText[level] ?? 'cs.reasoning')} description={i18n.t('cs.reasonLimitDesc')}>
				{#snippet control()}
					<OptionalNumber value={s[key]} placeholder={String(chatDefaults[key])} min={-1} max={2147483} label={i18n.t(reasoningText[level] ?? 'cs.reasoning')} onCommit={(value) => void save({ [key]: value ?? chatDefaults[key] })} />
				{/snippet}
			</SettingRow>
		{/each}
		<SettingRow icon="edit" title={i18n.t('cs.metaUser')}>
			{#snippet control({ controlId, titleId })}
				<input class="field" id={controlId} aria-labelledby={titleId} value={s.metaUser} maxlength={128} onchange={(event) => void save({ metaUser: event.currentTarget.value.trim() })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="edit" title={i18n.t('cs.metaLocale')} description={i18n.t('cs.metaLocaleDesc')}>
			{#snippet control({ controlId, titleId, descId })}
				<input class="field" id={controlId} aria-labelledby={titleId} aria-describedby={descId} value={s.metaLocale} maxlength={256} onchange={(event) => void save({ metaLocale: event.currentTarget.value.trim() })} />
			{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('cs.sampling')} min="advanced">
		<SettingRow icon="bolt" title={i18n.t('chat.temperature')} description={i18n.t('cs.temperatureDesc')}>
			{#snippet control()}
				<Range min={0} max={2} step={0.05} bind:value={temperature} format={(value) => fixed(value)} aria-label={i18n.t('cs.temperatureLabel')} onchange={() => void save({ temperature })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="gauge" title={i18n.t('chat.topP')} description={i18n.t('cs.topPDesc')}>
			{#snippet control()}
				<Range min={0} max={1} step={0.05} bind:value={topP} format={(value) => fixed(value)} aria-label={i18n.t('cs.topPLabel')} onchange={() => void save({ top_p: topP })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="list" title={i18n.t('cs.topK')} description={i18n.t('cs.topKDesc')}>
			{#snippet control(ids)}
				<OptionalNumber value={s.top_k} placeholder={engine('top_k')} min={0} max={1000} labelledby={ids.titleId} describedby={ids.descId} onCommit={(value) => void save({ top_k: value })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="gauge" title={i18n.t('cs.minP')} description={i18n.t('cs.minPDesc')}>
			{#snippet control(ids)}
				<OptionalNumber value={s.min_p} placeholder={engine('min_p')} min={0} max={1} decimal labelledby={ids.titleId} describedby={ids.descId} onCommit={(value) => void save({ min_p: value })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="lines" title={i18n.t('chat.maxTokens')} description={i18n.t('cs.maxTokensDesc')}>
			{#snippet control(ids)}
				<OptionalNumber value={s.max_tokens} placeholder={i18n.t('cs.none')} min={1} max={1_000_000} labelledby={ids.titleId} describedby={ids.descId} onCommit={(value) => void save({ max_tokens: value })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="key" title={i18n.t('chat.seed')} description={i18n.t('cs.seedDesc')}>
			{#snippet control(ids)}
				<OptionalNumber value={s.seed} placeholder={i18n.t('cs.none')} min={-1} max={4_294_967_295} labelledby={ids.titleId} describedby={ids.descId} onCommit={(value) => void save({ seed: value })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="pause" layout="stack" title={i18n.t('chat.stopStrings')} description={i18n.t('cs.stopDesc')}>
			{#snippet control(ids)}
				<textarea class="field mono short" id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} spellcheck="false" bind:value={stop} onchange={() => void save({ stop })}></textarea>
			{/snippet}
		</SettingRow>
		<SettingRow icon="refresh" layout="stack" min="developer" title={i18n.t('cs.penalties')} description={i18n.t('cs.penaltiesDesc')}>
			{#snippet control()}
				<div class="mfields">
					{@render field('repeat_penalty', 'cs.repeat', 0, 10, true)}
					{@render field('presence_penalty', 'cs.presence', -10, 10, true)}
					{@render field('frequency_penalty', 'cs.frequency', -10, 10, true)}
					{@render field('repeat_last_n', 'cs.lastN', -1, 1_000_000, false)}
				</div>
			{/snippet}
		</SettingRow>
		<SettingRow icon="grid" layout="stack" min="developer" title={i18n.t('cs.dry')} description={i18n.t('cs.dryDesc')}>
			{#snippet control()}
				<div class="mfields">
					{@render field('dry_multiplier', 'cs.dryMultiplier', 0, 10, true)}
					{@render field('dry_base', 'cs.dryBase', 1, 10, true)}
					{@render field('dry_allowed_length', 'cs.dryAllowed', 0, 1000, false)}
					{@render field('dry_penalty_last_n', 'cs.lastN', -1, 1_000_000, false)}
				</div>
			{/snippet}
		</SettingRow>
		<SettingRow icon="sparkle" layout="stack" min="developer" title={i18n.t('cs.xtc')} description={i18n.t('cs.xtcDesc')}>
			{#snippet control()}
				<div class="mfields">
					{@render field('xtc_probability', 'cs.xtcProbability', 0, 1, true)}
					{@render field('xtc_threshold', 'cs.xtcThreshold', 0, 1, true)}
				</div>
			{/snippet}
		</SettingRow>
		<SettingRow icon="gauge" layout="stack" min="developer" title={i18n.t('cs.typical')} description={i18n.t('cs.typicalDesc')}>
			{#snippet control()}
				<div class="mfields">
					{@render field('typ_p', 'cs.typP', 0, 1, true)}
					{@render field('dynatemp_range', 'cs.dynatempRange', 0, 5, true)}
					{@render field('dynatemp_exponent', 'cs.dynatempExponent', 0, 10, true)}
				</div>
			{/snippet}
		</SettingRow>
		<SettingRow icon="list" layout="stack" min="developer" title={i18n.t('cs.samplers')} description={i18n.t('cs.samplersDesc')}>
			{#snippet control(ids)}
				<TextField variant="mono" id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} placeholder={defaultSamplers} bind:value={samplers} onchange={() => void save({ samplers: samplers.trim() })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="cpu" min="developer" title={i18n.t('cs.backendSampling')} description={i18n.t('cs.backendSamplingDesc')}>
			{#snippet control(ids)}{@render toggle('backend_sampling', ids)}{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('cs.writing')}>
		<SettingRow icon="keyboard" title={i18n.t('cs.sendKey')} description={i18n.t('cs.sendKeyDesc')}>
			{#snippet control(ids)}
				<Segmented options={sendOptions} value={s.sendKey} labelledby={ids.titleId} describedby={ids.descId} onchange={(value) => void save({ sendKey: value })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="clip" title={i18n.t('cs.pasteToFile')} description={i18n.t('cs.pasteToFileDesc')}>
			{#snippet control(ids)}
				<NumberInput value={s.pasteToFile} min={0} max={1_000_000} label={i18n.t('cs.pasteToFileLabel')} describedby={ids.descId} onCommit={(value) => void save({ pasteToFile: value })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="photo" title={i18n.t('cs.imageSize')} description={i18n.t('cs.imageSizeDesc')}>
			{#snippet control(ids)}
				<Select id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} options={imageOptions} value={String(s.maxImageMegapixels)} onchange={(value) => void save({ maxImageMegapixels: Number(value) })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="file" title={i18n.t('cs.pdfImages')} description={i18n.t('cs.pdfImagesDesc')}>
			{#snippet control(ids)}{@render toggle('pdfAsImage', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="file" min="advanced" title={i18n.t('cs.pdfDpi')} description={i18n.t('cs.pdfDpiDesc')}>
			{#snippet control(ids)}
				<NumberInput value={s.pdfDpi} min={36} max={600} labelledby={ids.titleId} describedby={ids.descId} onCommit={(value) => void save({ pdfDpi: value })} /><span class="muted">{'DPI'}</span>
			{/snippet}
		</SettingRow>
		<SettingRow icon="edit" min="advanced" title={i18n.t('cs.liveMarkdown')} description={i18n.t('cs.liveMarkdownDesc')}>
			{#snippet control(ids)}{@render toggle('liveMarkdown', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="copy" min="developer" title={i18n.t('cs.copyPlain')} description={i18n.t('cs.copyPlainDesc')}>
			{#snippet control(ids)}{@render toggle('copyTextAsPlain', ids)}{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('cs.display')}>
		<SettingRow icon="brain" title={i18n.t('cs.showThinking')} description={i18n.t('cs.showThinkingDesc')}>
			{#snippet control(ids)}{@render toggle('showThinking', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="bolt" title={i18n.t('cs.stats')} description={i18n.t('cs.statsDesc')}>
			{#snippet control(ids)}
				<Segmented options={statsOptions} value={s.stats} labelledby={ids.titleId} describedby={ids.descId} onchange={(value) => void save({ stats: value })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="bolt" min="advanced" title={i18n.t('cs.statsAll')} description={i18n.t('cs.statsAllDesc')}>
			{#snippet control(ids)}{@render toggle('statsOnAll', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="lines" title={i18n.t('cs.autoScroll')} description={i18n.t('cs.autoScrollDesc')}>
			{#snippet control(ids)}{@render toggle('autoScroll', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="code" min="advanced" title={i18n.t('cs.fullHeight')} description={i18n.t('cs.fullHeightDesc')}>
			{#snippet control(ids)}{@render toggle('fullHeight', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="edit" min="advanced" title={i18n.t('cs.userMarkdown')} description={i18n.t('cs.userMarkdownDesc')}>
			{#snippet control(ids)}{@render toggle('userMarkdown', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="next" min="advanced" title={i18n.t('cs.continue')} description={i18n.t('cs.continueDesc')}>
			{#snippet control(ids)}{@render toggle('continueButton', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="brain" min="advanced" title={i18n.t('cs.thinkingMarkdown')} description={i18n.t('cs.thinkingMarkdownDesc')}>
			{#snippet control(ids)}{@render toggle('thinkingMarkdown', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="eye" min="advanced" title={i18n.t('cs.showSystem')} description={i18n.t('cs.showSystemDesc')}>
			{#snippet control(ids)}{@render toggle('showSystem', ids)}{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('cs.long')}>
		<SettingRow icon="layers" title={i18n.t('cs.compact')} description={i18n.t('cs.compactDesc')}>
			{#snippet control(ids)}{@render toggle('autoCompact', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="gauge" min="advanced" title={i18n.t('cs.compactAt')} description={i18n.t('cs.compactAtDesc')}>
			{#snippet control(ids)}<NumberInput labelledby={ids.titleId} describedby={ids.descId} disabled={!s.autoCompact} value={s.compactPercent} min={10} max={100} onCommit={(value) => void save({ compactPercent: value })} /><span class="muted">%</span>{/snippet}
		</SettingRow>
		<SettingRow icon="pin" min="developer" title={i18n.t('cs.compactKeep')} description={i18n.t('cs.compactKeepDesc')}>
			{#snippet control(ids)}<NumberInput labelledby={ids.titleId} describedby={ids.descId} value={s.compactKeep} min={0} max={100} onCommit={(value) => void save({ compactKeep: value })} />{/snippet}
		</SettingRow>
		<SettingRow icon="code" min="developer" layout="stack" title={i18n.t('cs.compactPrompt')} description={i18n.t('cs.compactPromptDesc')}>
			{#snippet control(ids)}<TextArea mono id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} spellcheck={false} placeholder={SUMMARY_PROMPT} bind:value={summary} onchange={() => void save({ compactPrompt: summary.trim() })} />{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('cs.titles')}>
		<SettingRow icon="chat" title={i18n.t('cs.titleMode')} description={i18n.t('cs.titleModeDesc')}>
			{#snippet extra()}{#if s.titleMode === 'helper' && live.status?.config && !live.status.config.background_model}<span class="note-text">{i18n.t('cs.titleNoHelper')}</span>{/if}{/snippet}
			{#snippet control(ids)}
				<Segmented options={titleOptions} value={s.titleMode} labelledby={ids.titleId} describedby={ids.descId} onchange={(value) => void save({ titleMode: value })} />
			{/snippet}
		</SettingRow>
		{#if s.titleMode === 'helper'}
			<SettingRow icon="edit" layout="stack" min="developer" title={i18n.t('cs.titleTemplate')} description={i18n.t('cs.titleTemplateDesc')}>
				{#snippet control(ids)}
					<TextArea mono id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} spellcheck={false} placeholder={TITLE_TEMPLATE} bind:value={template} onchange={() => void save({ titleTemplate: template.trim() })} />
				{/snippet}
			</SettingRow>
		{/if}
	</SettingGroup>

	<SettingGroup title={i18n.t('cs.developer')} min="developer">
		<SettingRow icon="brain" title={i18n.t('cs.rawOutput')} description={i18n.t('cs.rawOutputDesc')}>
			{#snippet control(ids)}{@render toggle('rawOutput', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="db" title={i18n.t('cs.preEncode')} description={i18n.t('cs.preEncodeDesc')}>
			{#snippet control(ids)}{@render toggle('preEncode', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="brain" title={i18n.t('cs.excludeReasoning')} description={i18n.t('cs.excludeReasoningDesc')}>
			{#snippet control(ids)}{@render toggle('excludeReasoning', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="code" title={i18n.t('cs.rawSwitch')} description={i18n.t('cs.rawSwitchDesc')}>
			{#snippet control(ids)}{@render toggle('rawSwitch', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="code" layout="stack" title={i18n.t('cs.customJson')} description={i18n.t('cs.customJsonDesc')}>
			{#snippet control(ids)}
				<textarea class={['field', 'mono', customBad && 'bad']} id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={customBad ? `${ids.controlId}-bad` : ids.descId} aria-invalid={customBad} bind:value={custom} onchange={saveCustom}></textarea>
				{#if customBad}<p class="bad-note" id="{ids.controlId}-bad"><Icon name="alert" />{i18n.t('cs.customJsonBad')}</p>{/if}
			{/snippet}
		</SettingRow>
	</SettingGroup>
</div>

<style>
	.head { display: flex; align-items: center; gap: 12px; }
	.head h2 { font: 600 var(--fs-heading)/1.3 var(--font-display); margin: 0 0 4px; }
	.saved { display: inline-flex; align-items: center; gap: 4px; font-size: 12.5px; color: var(--success); }
	.saved :global(svg.i) { width: 14px; height: 14px; }
	.field { width: 100%; min-height: 88px; padding: 10px 12px; line-height: 1.6; resize: vertical; border-radius: var(--r-control); border: 1px solid var(--control-border); background: var(--surface); }
	.field:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
	.field.mono { font-family: var(--font-mono); font-size: 13px; direction: ltr; text-align: start; }
	.field.short { min-height: 64px; }
	.field.bad { border-color: var(--danger); }
	.bad-note { display: flex; align-items: center; gap: 6px; margin: 6px 0 0; font-size: 12.5px; color: var(--danger); }
	.bad-note :global(svg.i) { width: 14px; height: 14px; }
	.note-text { color: var(--text-2); }
	.spanel-inner :global(.range-wrap) { min-width: 220px; }
</style>
