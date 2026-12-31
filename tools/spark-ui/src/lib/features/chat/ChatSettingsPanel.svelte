<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import TextArea from '$lib/design-system/components/TextArea.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { describeError, errorText } from '$lib/api/errors';
	import NumberInput from '$lib/features/models/NumberInput.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import '$lib/i18n/messages/he-help';
	import { useRowMarks } from '$lib/state/row-marks.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import OptionalNumber from './OptionalNumber.svelte';
	import { parseCustom } from './request';
	import { chatDefaults, type ChatSettings, type ReasoningChoice, type StatsMode, type ThinkingView } from './settings';
	import { SUMMARY_PROMPT } from './compaction';
	import { TITLE_TEMPLATE } from './title';
	import { budgetLevels, reasoningName, timeKeys, tokenKeys } from './reasoning';

	// Settings > Chat (4.1 to 4.7): the defaults of every new chat. A value equal to the default is not stored,
	// and an empty number means the engine decides (its value shows faded in the box).
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const explain = useExplain();
	const toast = useToast();
	const s = $derived(chat.defaults);
	let customBad = $state(false);

	// What the user types in a field stays until the saved value of that field changes, and not when another setting is saved.
	const keptSystem = $derived(s.systemPrompt);
	const keptStop = $derived(s.stop);
	const keptCustom = $derived(s.customJson);
	const keptTemplate = $derived(s.titleTemplate);
	const keptSummary = $derived(s.compactPrompt);
	let system = $derived(keptSystem);
	let stop = $derived(keptStop);
	let custom = $derived(keptCustom);
	let template = $derived(keptTemplate);
	let summary = $derived(keptSummary);

	const marks = useRowMarks<ChatSettings>(() => s, () => chatDefaults, (patch) => save(patch));

	async function save(patch: Partial<ChatSettings>) {
		try {
			await chat.saveDefaults(patch);
			marks.saved(patch);
			if ('customJson' in patch) customBad = false;
		} catch (reason) {
			marks.failed(patch, errorText(describeError(reason, i18n.locale)));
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

	const reasoningOptions = $derived([...new Set(['model', 'off', ...budgetLevels, 'minimal', 'xhigh', s.reasoning])].map((value) => ({ value, label: reasoningName(value, i18n.t) })));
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
	const thinkingTexts = { line: 'cs.thinkingLineDesc', timeline: 'cs.thinkingTimelineDesc', full: 'cs.thinkingFullDesc' } as const;
	const thinkingOptions = $derived<{ value: ThinkingView; label: string }[]>([
		{ value: 'line', label: i18n.t('cs.thinkingLine') },
		{ value: 'timeline', label: i18n.t('cs.thinkingTimeline') },
		{ value: 'full', label: i18n.t('cs.thinkingFull') }
	]);
	const titleOptions = $derived<{ value: ChatSettings['titleMode']; label: string }[]>([
		{ value: 'first-line', label: i18n.t('cs.titleFirstLine') },
		{ value: 'helper', label: i18n.t('cs.titleHelper') }
	]);
	const sendOptions: { value: ChatSettings['sendKey']; label: string }[] = [
		{ value: 'enter', label: 'Enter' },
		{ value: 'ctrl-enter', label: 'Ctrl+Enter' }
	];
</script>

{#snippet toggle(key: 'autoCompact' | 'backend_sampling' | 'pdfAsImage' | 'liveMarkdown' | 'copyTextAsPlain' | 'thinkingHebrew' | 'statsOnAll' | 'autoScroll' | 'fullHeight' | 'userMarkdown' | 'continueButton' | 'thinkingMarkdown' | 'showSystem' | 'rawOutput' | 'preEncode' | 'excludeReasoning' | 'rawSwitch', ids: { controlId: string; titleId: string; descId: string | undefined })}
	<Switch id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} checked={s[key]} onchange={(event) => void save({ [key]: event.currentTarget.checked })} />
{/snippet}

<div class="spanel-inner" data-panel="chat">
	<header class="spanel-head">
		<h2>{i18n.t('settings.chat')}</h2>
		<div class="page-sub">{i18n.t('cs.sub')}</div>
	</header>

	<SettingGroup title={i18n.t('cs.newChat')}>
		<SettingRow icon="edit" layout="stack" title={i18n.t('cs.system')} {...explain('cs.systemDesc')} {...marks.row('systemPrompt')}>
			{#snippet control(ids)}
				<textarea class="field" id={ids.controlId} aria-label={i18n.t('cs.systemLabel')} aria-describedby={ids.descId} bind:value={system} onchange={() => void save({ systemPrompt: system })}></textarea>
			{/snippet}
		</SettingRow>
		<SettingRow icon="brain" title={i18n.t('cs.reasoning')} {...explain('cs.reasoningDesc')} {...marks.row('reasoning')}>
			{#snippet control(ids)}
				<Select id={ids.controlId} aria-label={i18n.t('cs.reasoningLabel')} aria-describedby={ids.descId} options={reasoningOptions} value={s.reasoning} onchange={(value) => void save({ reasoning: value })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="brain" min="advanced" title={i18n.t('cs.reasonUnit')} {...marks.row('reasoningUnit')}>
			{#snippet control({ titleId })}
				<Select options={budgetUnits} value={s.reasoningUnit} aria-labelledby={titleId} onchange={(value) => void save({ reasoningUnit: value })} />
			{/snippet}
		</SettingRow>
		{#each budgetLevels as level (level)}
			{@const key = budgetFields[level]}
			<SettingRow icon="brain" min="advanced" title={reasoningName(level, i18n.t)} {...explain('cs.reasonLimitDesc')} {...marks.row(key)}>
				{#snippet control()}
					<OptionalNumber value={s[key]} placeholder={String(chatDefaults[key])} says={{ [-1]: i18n.t('field.noLimit') }} min={-1} max={2147483} label={reasoningName(level, i18n.t)} onCommit={(value) => void save({ [key]: value ?? chatDefaults[key] })} />
				{/snippet}
			</SettingRow>
		{/each}
		<SettingRow icon="edit" title={i18n.t('cs.metaUser')} {...marks.row('metaUser')}>
			{#snippet control({ controlId, titleId })}
				<TextField id={controlId} aria-labelledby={titleId} value={s.metaUser} maxlength={128} onchange={(event) => void save({ metaUser: event.currentTarget.value.trim() })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="edit" title={i18n.t('cs.metaLocale')} {...explain('cs.metaLocaleDesc')} {...marks.row('metaLocale')}>
			{#snippet control({ controlId, titleId, descId })}
				<TextField id={controlId} aria-labelledby={titleId} aria-describedby={descId} value={s.metaLocale} maxlength={256} onchange={(event) => void save({ metaLocale: event.currentTarget.value.trim() })} />
			{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('smp.lengthStop')} min="advanced">
		<SettingRow icon="lines" title={i18n.t('chat.maxTokens')} {...explain('cs.maxTokensDesc')} {...marks.row('max_tokens')}>
			{#snippet control(ids)}
				<OptionalNumber value={s.max_tokens} placeholder={i18n.t('field.noLimit')} min={1} max={1_000_000} labelledby={ids.titleId} describedby={ids.descId} onCommit={(value) => void save({ max_tokens: value })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="pause" layout="stack" title={i18n.t('chat.stopStrings')} {...explain('cs.stopDesc')} {...marks.row('stop')}>
			{#snippet control(ids)}
				<textarea class="field mono short" id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} spellcheck="false" placeholder={i18n.t('cs.stopEach')} bind:value={stop} onchange={() => void save({ stop })}></textarea>
			{/snippet}
		</SettingRow>
		<SettingRow icon="cpu" min="developer" title={i18n.t('cs.backendSampling')} {...explain('cs.backendSamplingDesc')} {...marks.row('backend_sampling')}>
			{#snippet control(ids)}{@render toggle('backend_sampling', ids)}{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('cs.writing')}>
		<SettingRow icon="keyboard" title={i18n.t('cs.sendKey')} {...explain('cs.sendKeyDesc')} {...marks.row('sendKey')}>
			{#snippet control(ids)}
				<Segmented options={sendOptions} value={s.sendKey} labelledby={ids.titleId} describedby={ids.descId} onchange={(value) => void save({ sendKey: value })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="clip" title={i18n.t('cs.pasteToFile')} {...explain('cs.pasteToFileDesc')} {...marks.row('pasteToFile')}>
			{#snippet control(ids)}
				<NumberInput says={{ 0: i18n.t('field.off') }} value={s.pasteToFile} min={0} max={1_000_000} label={i18n.t('cs.pasteToFileLabel')} describedby={ids.descId} onCommit={(value) => void save({ pasteToFile: value })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="photo" title={i18n.t('cs.imageSize')} {...explain('cs.imageSizeDesc')} {...marks.row('maxImageMegapixels')}>
			{#snippet control(ids)}
				<Select id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} options={imageOptions} value={String(s.maxImageMegapixels)} onchange={(value) => void save({ maxImageMegapixels: Number(value) })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="file" title={i18n.t('cs.pdfImages')} {...explain('cs.pdfImagesDesc')} {...marks.row('pdfAsImage')}>
			{#snippet control(ids)}{@render toggle('pdfAsImage', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="file" min="advanced" title={i18n.t('cs.pdfDpi')} {...explain('cs.pdfDpiDesc')} {...marks.row('pdfDpi')}>
			{#snippet control(ids)}
				<NumberInput value={s.pdfDpi} min={36} max={600} labelledby={ids.titleId} describedby={ids.descId} onCommit={(value) => void save({ pdfDpi: value })} /><span class="muted">{'DPI'}</span>
			{/snippet}
		</SettingRow>
		<SettingRow icon="edit" min="advanced" title={i18n.t('cs.liveMarkdown')} {...explain('cs.liveMarkdownDesc')} {...marks.row('liveMarkdown')}>
			{#snippet control(ids)}{@render toggle('liveMarkdown', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="copy" min="developer" title={i18n.t('cs.copyPlain')} {...explain('cs.copyPlainDesc')} {...marks.row('copyTextAsPlain')}>
			{#snippet control(ids)}{@render toggle('copyTextAsPlain', ids)}{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('cs.display')}>
		<SettingRow icon="brain" title={i18n.t('cs.thinkingView')} description={i18n.t(thinkingTexts[s.thinkingView])} {...marks.row('thinkingView')}>
			{#snippet control(ids)}
				<Segmented options={thinkingOptions} value={s.thinkingView} labelledby={ids.titleId} describedby={ids.descId} onchange={(value) => void save({ thinkingView: value })} />
			{/snippet}
		</SettingRow>
		<!-- Only the window in Hebrew has a dictionary. -->
		{#if i18n.locale === 'he'}
			<SettingRow icon="globe" title={i18n.t('cs.thinkingHebrew')} {...explain('cs.thinkingHebrewDesc')} {...marks.row('thinkingHebrew')}>
				{#snippet control(ids)}{@render toggle('thinkingHebrew', ids)}{/snippet}
			</SettingRow>
		{/if}
		<SettingRow icon="bolt" title={i18n.t('cs.stats')} {...explain('cs.statsDesc')} {...marks.row('stats')}>
			{#snippet control(ids)}
				<Segmented options={statsOptions} value={s.stats} labelledby={ids.titleId} describedby={ids.descId} onchange={(value) => void save({ stats: value })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="bolt" min="advanced" title={i18n.t('cs.statsAll')} {...explain('cs.statsAllDesc')} {...marks.row('statsOnAll')}>
			{#snippet control(ids)}{@render toggle('statsOnAll', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="lines" title={i18n.t('cs.autoScroll')} {...explain('cs.autoScrollDesc')} {...marks.row('autoScroll')}>
			{#snippet control(ids)}{@render toggle('autoScroll', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="code" min="advanced" title={i18n.t('cs.fullHeight')} {...explain('cs.fullHeightDesc')} {...marks.row('fullHeight')}>
			{#snippet control(ids)}{@render toggle('fullHeight', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="edit" min="advanced" title={i18n.t('cs.userMarkdown')} {...explain('cs.userMarkdownDesc')} {...marks.row('userMarkdown')}>
			{#snippet control(ids)}{@render toggle('userMarkdown', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="next" min="advanced" title={i18n.t('cs.continue')} {...explain('cs.continueDesc')} {...marks.row('continueButton')}>
			{#snippet control(ids)}{@render toggle('continueButton', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="brain" min="advanced" title={i18n.t('cs.thinkingMarkdown')} {...explain('cs.thinkingMarkdownDesc')} {...marks.row('thinkingMarkdown')}>
			{#snippet control(ids)}{@render toggle('thinkingMarkdown', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="eye" min="advanced" title={i18n.t('cs.showSystem')} {...explain('cs.showSystemDesc')} {...marks.row('showSystem')}>
			{#snippet control(ids)}{@render toggle('showSystem', ids)}{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('cs.long')}>
		<SettingRow icon="layers" title={i18n.t('cs.compact')} {...explain('cs.compactDesc')} {...marks.row('autoCompact')}>
			{#snippet control(ids)}{@render toggle('autoCompact', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="gauge" min="advanced" title={i18n.t('cs.compactAt')} {...explain('cs.compactAtDesc')} {...marks.row('compactPercent')}>
			{#snippet control(ids)}<NumberInput labelledby={ids.titleId} describedby={ids.descId} disabled={!s.autoCompact} value={s.compactPercent} min={10} max={100} onCommit={(value) => void save({ compactPercent: value })} /><span class="muted">%</span>{/snippet}
		</SettingRow>
		<SettingRow icon="pin" min="developer" title={i18n.t('cs.compactKeep')} {...explain('cs.compactKeepDesc')} {...marks.row('compactKeep')}>
			{#snippet control(ids)}<NumberInput labelledby={ids.titleId} describedby={ids.descId} value={s.compactKeep} min={0} max={100} onCommit={(value) => void save({ compactKeep: value })} />{/snippet}
		</SettingRow>
		<SettingRow icon="code" min="developer" layout="stack" title={i18n.t('cs.compactPrompt')} {...explain('cs.compactPromptDesc')} {...marks.row('compactPrompt')}>
			{#snippet control(ids)}<TextArea mono id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} spellcheck={false} placeholder={`${i18n.t('cs.compactBuiltIn')}\n${SUMMARY_PROMPT}`} bind:value={summary} onchange={() => void save({ compactPrompt: summary.trim() })} />{/snippet}
		</SettingRow>
	</SettingGroup>

	<SettingGroup title={i18n.t('cs.titles')}>
		<SettingRow icon="chat" title={i18n.t('cs.titleMode')} {...explain('cs.titleModeDesc')} {...marks.row('titleMode')}>
			{#snippet extra()}{#if s.titleMode === 'helper' && live.status?.config && !live.status.config.background_model}<span class="note-text">{i18n.t('cs.titleNoHelper')}</span>{/if}{/snippet}
			{#snippet control(ids)}
				<Segmented options={titleOptions} value={s.titleMode} labelledby={ids.titleId} describedby={ids.descId} onchange={(value) => void save({ titleMode: value })} />
			{/snippet}
		</SettingRow>
		{#if s.titleMode === 'helper'}
			<SettingRow icon="edit" layout="stack" min="developer" title={i18n.t('cs.titleTemplate')} description={i18n.t('cs.titleTemplateDesc')} {...marks.row('titleTemplate')}>
				{#snippet control(ids)}
					<TextArea mono id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={ids.descId} spellcheck={false} placeholder={TITLE_TEMPLATE} bind:value={template} onchange={() => void save({ titleTemplate: template.trim() })} />
				{/snippet}
			</SettingRow>
		{/if}
	</SettingGroup>

	<SettingGroup title={i18n.t('cs.developer')} min="developer">
		<SettingRow icon="brain" title={i18n.t('cs.rawOutput')} {...explain('cs.rawOutputDesc')} {...marks.row('rawOutput')}>
			{#snippet control(ids)}{@render toggle('rawOutput', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="db" title={i18n.t('cs.preEncode')} {...explain('cs.preEncodeDesc')} {...marks.row('preEncode')}>
			{#snippet control(ids)}{@render toggle('preEncode', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="brain" title={i18n.t('cs.excludeReasoning')} {...explain('cs.excludeReasoningDesc')} {...marks.row('excludeReasoning')}>
			{#snippet control(ids)}{@render toggle('excludeReasoning', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="code" title={i18n.t('cs.rawSwitch')} {...explain('cs.rawSwitchDesc')} {...marks.row('rawSwitch')}>
			{#snippet control(ids)}{@render toggle('rawSwitch', ids)}{/snippet}
		</SettingRow>
		<SettingRow icon="code" layout="stack" title={i18n.t('cs.customJson')} {...explain('cs.customJsonDesc')} {...marks.row('customJson')}>
			{#snippet control(ids)}
				<textarea class={['field', 'mono', customBad && 'bad']} id={ids.controlId} aria-labelledby={ids.titleId} aria-describedby={customBad ? `${ids.controlId}-bad` : ids.descId} aria-invalid={customBad} bind:value={custom} onchange={saveCustom}></textarea>
				{#if customBad}<p class="bad-note" id="{ids.controlId}-bad"><Icon name="alert" />{i18n.t('cs.customJsonBad')}</p>{/if}
			{/snippet}
		</SettingRow>
	</SettingGroup>
</div>

<style>
	.field { width: 100%; min-height: 88px; padding: 10px 12px; line-height: 1.6; resize: vertical; border-radius: var(--r-control); border: 1px solid var(--control-border); background: var(--surface); }
	.field:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
	.field.mono { font-family: var(--font-mono); font-size: 13px; direction: ltr; text-align: start; }
	.field.short { min-height: 64px; }
	.field.bad { border-color: var(--danger); }
	.bad-note { display: flex; align-items: center; gap: 6px; margin: 6px 0 0; font-size: 13px; color: var(--danger); }
	.bad-note :global(svg.i) { width: 14px; height: 14px; }
	.note-text { color: var(--text-2); }
</style>
