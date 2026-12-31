<script lang="ts">
	import { untrack } from 'svelte';
	import { api } from '$lib/api/client';
	import type { LibraryModel, ModelProfile, ModelProfileState, ModelTemplate, PagingMetrics } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import LevelSlider from '$lib/design-system/components/LevelSlider.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import SettingGroup from '$lib/design-system/components/SettingGroup.svelte';
	import SettingRow from '$lib/design-system/components/SettingRow.svelte';
	import Switch from '$lib/design-system/components/Switch.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { fold } from '$lib/design-system/motion';
	import { tip } from '$lib/design-system/tip';
	import { formatBytes } from '$lib/format';
	import '$lib/i18n/messages/he-help';
	import { useRowMarks } from '$lib/state/row-marks.svelte';
	import { useExplain, useI18n, useLevel } from '$lib/state/ui-scope';
	import ExpertCacheRow from './ExpertCacheRow.svelte';
	import PartButton from './PartButton.svelte';
	import NumberInput from './NumberInput.svelte';
	import OptionalNumber from '$lib/features/chat/OptionalNumber.svelte';
	import { budgetLevels, budgetText, reasoningName, type BudgetLevel } from '$lib/features/chat/reasoning';
	import { isMoe, type Fit } from './fit';
	import { cacheFixed } from './expert-cache';
	import { capabilitiesOf, partKind } from './model-info';
	import { fileNameOf } from './model-names';
	import { contextLabel, contextOptions, draftMethods, ngramMethods, ngramValue, ngramWrite, specChoiceOf, specChoices, specFiles, specMethodOf, speculativeList, speculativeSave, type NgramField, type SpecChoice } from './profile';

	interface Props {
		model: LibraryModel;
		// "main" is what people change often, and "more" is the rest, which folds.
		part: 'main' | 'more';
		settings: ModelProfileState;
		loaded: boolean;
		paging: PagingMetrics | null | undefined;
		fit: Fit;
		engines: string[];
		// The last change, when it was not saved.
		lost?: { changes: Partial<ModelProfile>; why: string } | null;
		onSave: (changes: Partial<ModelProfile>) => Promise<boolean>;
		onApplyCache: (mib: number) => void;
		onError: (error: unknown) => void;
	}

	let { model, part, settings, loaded, paging, fit, engines, lost = null, onSave, onApplyCache, onError }: Props = $props();
	const i18n = useI18n();
	const explain = useExplain();
	const level = useLevel();

	const profile = $derived(settings.profile);
	const usual = $derived(settings.defaults);
	const marks = useRowMarks<ModelProfile>(() => profile, () => usual, (patch) => put(patch));
	async function put(changes: Partial<ModelProfile>) {
		if (await onSave(changes)) marks.saved(changes);
	}

	// The parts of what the chat does with thinking are one value for the manager, and each has a row.
	type ChatReasoning = NonNullable<ModelProfile['chat_reasoning']>;
	const parts = useRowMarks<ChatReasoning>(() => profile.chat_reasoning ?? {}, () => usual && (usual.chat_reasoning ?? {}), (patch) => putPart(patch));
	async function putPart(patch: Partial<ChatReasoning>) {
		if (await onSave({ chat_reasoning: { ...profile.chat_reasoning, ...patch } })) parts.saved(patch);
	}
	// After a save that did not go through the page draws the settings again, with what was lost.
	untrack(() => {
		if (!lost) return;
		const { chat_reasoning: thinking, ...changes } = lost.changes;
		marks.failed(changes, lost.why);
		const before = profile.chat_reasoning ?? {};
		if (thinking) parts.failed(Object.fromEntries(Object.entries(thinking).filter(([key, value]) => value !== before[key as keyof ChatReasoning])), lost.why);
	});
	const cacheMark = $derived({ ...marks.row('cache_mode', 'cache'), changed: cacheFixed(profile), ...(usual && { onReset: () => void put({ cache_mode: 'auto' }) }) });
	const plan = $derived(settings.recommendation);
	const caps = $derived(capabilitiesOf(model));
	const moe = $derived(isMoe(model));
	// Speculative decoding: one choice in a menu (wave UI-8.4). MTP comes from layers in the model file or from a
	// separate MTP file; the other draft methods need a file that the manager checked for this model.
	const spec = $derived(settings.speculation);
	const drafts = $derived(spec?.drafts ?? []);
	const mtpBuiltin = $derived(spec?.mtp_builtin ?? Boolean(plan.supports_mtp));
	const methods = $derived(speculativeList(profile));
	const choice = $derived(specChoiceOf(methods));
	const choices = $derived(specChoices(spec, choice));
	const choiceFiles = $derived(specFiles(choice, drafts));
	const mtpSupported = $derived(mtpBuiltin || specFiles('mtp', drafts).length > 0 || caps.mtp || profile.mtp_model.trim() !== '');
	// A method that is on can always be turned off, also on a model that cannot run it.
	const mtpLocked = $derived(!mtpSupported && !methods.includes('draft-mtp'));
	let specKey = $state(0);
	const BUILTIN = '<builtin>';
	const choiceText: Record<SpecChoice, 'spec.off' | 'spec.mtpBuiltin' | 'spec.mtpFile' | 'spec.draft' | 'spec.eagle3' | 'spec.dflash' | 'spec.dflash2' | 'spec.dspark' | 'spec.lilicorr' | 'spec.ngram' | 'spec.combined'> = {
		off: 'spec.off', mtp: 'spec.mtpBuiltin', draft: 'spec.draft', eagle3: 'spec.eagle3', 'draft-dflash': 'spec.dflash', 'draft-dflash2': 'spec.dflash2',
		'draft-dspark': 'spec.dspark', 'draft-lilicorr': 'spec.lilicorr', ngram: 'spec.ngram', combined: 'spec.combined'
	};
	const choiceDesc: Record<Exclude<SpecChoice, 'combined'>, 'spec.descOff' | 'spec.descMtp' | 'spec.descDraft' | 'spec.descEagle3' | 'spec.descDflash' | 'spec.descNgram'> = {
		off: 'spec.descOff', mtp: 'spec.descMtp', draft: 'spec.descDraft', eagle3: 'spec.descEagle3', 'draft-dflash': 'spec.descDflash', 'draft-dflash2': 'spec.descDflash',
		'draft-dspark': 'spec.descDflash', 'draft-lilicorr': 'spec.descDflash', ngram: 'spec.descNgram'
	};
	const methodText: Record<string, 'spec.mtpShort' | 'spec.draft' | 'spec.eagle3' | 'spec.dflash' | 'spec.dflash2' | 'spec.dspark' | 'spec.lilicorr' | 'spec.ngramSimple' | 'spec.ngramMapK' | 'spec.ngramMapK4v' | 'spec.ngramMod' | 'spec.ngramCache'> = {
		'draft-mtp': 'spec.mtpShort', 'draft-simple': 'spec.draft', 'draft-eagle3': 'spec.eagle3', 'draft-dflash': 'spec.dflash', 'draft-dflash2': 'spec.dflash2',
		'draft-dspark': 'spec.dspark', 'draft-lilicorr': 'spec.lilicorr', 'ngram-simple': 'spec.ngramSimple', 'ngram-map-k': 'spec.ngramMapK',
		'ngram-map-k4v': 'spec.ngramMapK4v', 'ngram-mod': 'spec.ngramMod', 'ngram-cache': 'spec.ngramCache'
	};
	const methodLabel = (method: string) => (methodText[method] ? i18n.t(methodText[method]) : method);
	const choiceOptions = $derived(choices.map((value) => ({ value, label: value === 'mtp' && !mtpBuiltin ? i18n.t('spec.mtpFile') : i18n.t(choiceText[value]) })));
	// The files of the chosen method; MTP in the model counts as one source when the model has MTP layers.
	const fileOptions = $derived.by(() => {
		const list = choice === 'mtp' && mtpBuiltin ? [{ value: BUILTIN, label: i18n.t('spec.sourceBuiltin') }] : [];
		for (const file of choiceFiles) list.push({ value: file.path, label: i18n.t('spec.fileOption', { name: file.name, size: formatBytes(i18n.locale, file.size_bytes) }) });
		if (profile.mtp_model && !list.some((item) => item.value === profile.mtp_model)) list.push({ value: profile.mtp_model, label: fileNameOf(profile.mtp_model) });
		return list;
	});
	const fileValue = $derived(profile.mtp_model || (choice === 'mtp' && mtpBuiltin ? BUILTIN : (fileOptions[0]?.value ?? BUILTIN)));
	const needsFile = $derived(choice !== 'off' && choice !== 'ngram' && choice !== 'combined' && !(choice === 'mtp' && mtpBuiltin && fileOptions.length < 2));
	const ngramChoice = $derived(methods.find((method) => method.startsWith('ngram-')) ?? 'ngram-simple');
	const ngramOptions = $derived(ngramMethods.map((value) => ({ value: value as string, label: methodLabel(value) })));

	async function pickDraftFile(): Promise<string | undefined> {
		try {
			const chosen = await api.browseModelFile('model');
			return chosen.cancelled || !chosen.path ? undefined : chosen.path;
		} catch (reason) {
			onError(reason);
			return undefined;
		}
	}

	async function chooseSpec(next: SpecChoice) {
		if (next === choice || next === 'combined') return;
		if (next === 'off') return put(speculativeSave([]));
		if (next === 'ngram') return put(speculativeSave([ngramChoice]));
		const method = specMethodOf(next)!;
		if (next === 'mtp' && mtpBuiltin) return put({ ...speculativeSave([method]), mtp_model: '' });
		const path = specFiles(next, drafts)[0]?.path ?? (await pickDraftFile());
		if (!path) {
			specKey++;
			return;
		}
		put({ ...speculativeSave([method]), mtp_model: path });
	}

	async function chooseFile(value: string) {
		if (value === BUILTIN) return put({ mtp_model: '' });
		put({ mtp_model: value });
	}

	async function browseFile() {
		const path = await pickDraftFile();
		if (path) put({ mtp_model: path });
	}
	// The PLE cache works only for models with a per-layer embedding, such as Gemma 3n.
	const ple = $derived((model.metadata?.architecture ?? '').toLowerCase().includes('gemma3n'));
	const MIB = 1024 * 1024;

	// Context length: automatic, or one of the common sizes up to what the model was trained for.
	// The size goes back too, or the model would still wait for a load with nothing new.
	const contextMark = $derived({ ...marks.row('context_mode'), ...(usual && { onReset: () => void put({ context_mode: usual.context_mode, ctx_size: usual.ctx_size }) }) });
	const contextChoice = $derived(profile.context_mode === 'auto' ? 'auto' : String(profile.ctx_size));
	const contextChoices = $derived([
		{ value: 'auto', label: i18n.t('page.autoValue', { value: contextLabel(plan.ctx_size) }) },
		...contextOptions(model.metadata?.context_length ?? 0, profile.context_mode === 'manual' ? profile.ctx_size : 0).map((size) => ({ value: String(size), label: contextLabel(size) }))
	]);

	const modeChoices = $derived([
		{ value: 'auto' as const, label: i18n.t('row.modeAutoNow', { mode: i18n.t(plan.fits_in_ram ? 'row.modeNowRam' : 'row.modeNowSsd') }) },
		{ value: 'explicit' as const, label: i18n.t('row.modeExplicit') },
		{ value: 'os' as const, label: i18n.t('row.modeOs') },
		{ value: 'off' as const, label: i18n.t('row.modeOff') }
	]);

	const kvTypes = ['f16', 'bf16', 'q8_0', 'q5_1', 'q5_0', 'q4_1', 'q4_0', 'iq4_nl'].map((value) => ({ value, label: value }));
	const engineChoices = $derived([{ value: '', label: i18n.t('row.engineDefault') }, ...engines.map((id) => ({ value: id, label: id })), ...(profile.worker_engine && !engines.includes(profile.worker_engine) ? [{ value: profile.worker_engine, label: profile.worker_engine }] : [])]);
	const contextTextChoices = $derived([
		{ value: 'auto' as const, label: i18n.t('row.chatContextAuto') },
		{ value: 'on' as const, label: i18n.t('row.chatContextOn') },
		{ value: 'off' as const, label: i18n.t('row.chatContextOff') }
	]);
	// The manager loads the model with these budgets.
	const reasoningBudgets = { low: 512, medium: 2048, high: 8192, max: -1 } as const;
	const reasoningStops = $derived((['off', ...budgetLevels] as const).map((level) => ({ value: level, label: reasoningName(level, i18n.t), hint: level === 'off' ? i18n.t('chat.reasonOffHint') : budgetText(reasoningBudgets[level], 'tokens', i18n.t) })));
	// A depth that was set stays in reach, also for a model that does not seem to think. A model that compares texts writes nothing, so
	// it has no depth at all.
	const writes = $derived(!model.purpose);
	const canThink = $derived(writes && (plan.supports_reasoning !== false || profile.reasoning !== 'default'));

	// The chat template: from the model file, or a Jinja file. The preview reads the one in use.
	let templateOpen = $state(false);
	let template = $state<ModelTemplate | null>(null);
	let templateKey = $state(0);
	const templateName = $derived(profile.chat_template_file.split(/[\\/]/).pop() ?? '');
	const templateChoices = $derived([
		{ value: 'model', label: i18n.t('row.templateModel') },
		{ value: 'file', label: profile.chat_template_file ? i18n.t('row.templateFileNamed', { name: templateName }) : i18n.t('row.templateFile') }
	]);

	async function chooseTemplate(value: string) {
		if (value === 'model') {
			put({ chat_template_file: '' });
			template = null;
			return;
		}
		try {
			const chosen = await api.browseModelFile('template');
			if (!chosen.cancelled && chosen.path) {
				put({ chat_template_file: chosen.path });
				template = null;
			}
		} catch (reason) {
			onError(reason);
		}
		templateKey++;
	}

	async function toggleTemplate() {
		templateOpen = !templateOpen;
		if (!templateOpen || template) return;
		try {
			template = await api.getModelTemplate(model.id);
		} catch (reason) {
			templateOpen = false;
			onError(reason);
		}
	}

	function setMethods(next: string[]) {
		put(speculativeSave(next));
	}

	function toggleMethod(method: string, on: boolean) {
		const others = method.startsWith('draft-') && on ? methods.filter((item) => !item.startsWith('draft-')) : methods.filter((item) => item !== method);
		setMethods(on ? [...others, method] : others);
	}

	const ngramFields: { field: NgramField; label: 'row.ngramSizeN' | 'row.ngramSizeM' | 'row.ngramHits' | 'row.ngramMatch' | 'row.ngramMin' | 'row.ngramMax'; min: number; max: number }[] = [
		{ field: 'size-n', label: 'row.ngramSizeN', min: 1, max: 1024 },
		{ field: 'size-m', label: 'row.ngramSizeM', min: 1, max: 1024 },
		{ field: 'min-hits', label: 'row.ngramHits', min: 1, max: 65535 },
		{ field: 'n-match', label: 'row.ngramMatch', min: 1, max: 1024 },
		{ field: 'n-min', label: 'row.ngramMin', min: 0, max: 1024 },
		{ field: 'n-max', label: 'row.ngramMax', min: 0, max: 1024 }
	];
</script>

{#snippet depth()}
	<SettingRow icon="brain" layout="stack" title={i18n.t('row.reasoning')} {...explain('row.reasoningDesc')} {...marks.row('reasoning')} description={plan.supports_reasoning === false ? i18n.t('row.reasoningUnsupported') : undefined}>
		{#snippet control({ descId })}
			{#if canThink}
				<div class="depth">
					<LevelSlider
						label={i18n.t('row.reasoning')}
						stops={reasoningStops}
						value={profile.reasoning === 'default' ? null : profile.reasoning}
						defaultLabel={i18n.t('row.reasoningDefault')}
						defaultHint={i18n.t('row.reasoningDefaultHint')}
						resetLabel={i18n.t('chat.reasonReset')}
						canReset={!usual && profile.reasoning !== 'default'}
						describedby={descId}
						onChange={(value) => put({ reasoning: value as ModelProfile['reasoning'] })}
						onReset={() => put({ reasoning: 'default' })}
					/>
				</div>
			{/if}
		{/snippet}
	</SettingRow>
{/snippet}

{#if part === 'main'}
<SettingGroup title={i18n.t('page.main')}>
	<SettingRow icon="lines" title={i18n.t('row.context')} {...explain('row.contextDesc')} {...contextMark}>
		{#snippet control({ titleId, descId })}
			<Select
				options={contextChoices}
				value={contextChoice}
				aria-labelledby={titleId}
				aria-describedby={descId}
				onchange={(value) => put(value === 'auto' ? { context_mode: 'auto' } : { context_mode: 'manual', ctx_size: Number(value) })}
			/>
		{/snippet}
	</SettingRow>
	{#if canThink}{@render depth()}{/if}
</SettingGroup>
{:else}
<SettingGroup title={i18n.t('group.memory')}>
	<SettingRow icon="gauge" title={i18n.t('row.memory')} {...explain('row.memoryDesc')} {...marks.row('memory_mode')}>
		{#snippet control({ titleId, descId })}
			<Segmented
				options={[
					{ value: 'auto', label: i18n.t('row.memoryAuto') },
					{ value: 'manual', label: i18n.t('row.memoryManual') }
				]}
				value={profile.memory_mode}
				labelledby={titleId}
				describedby={descId}
				onchange={(value) => put({ memory_mode: value })}
			/>
		{/snippet}
	</SettingRow>
</SettingGroup>

{#if moe}
	<SettingGroup title={i18n.t('group.paging')} min="advanced">
		<SettingRow icon="drive" title={i18n.t('row.mode')} {...explain('row.modeDesc')} {...marks.row('mode')}>
			{#snippet control({ titleId, descId })}
				<Select options={modeChoices} value={profile.mode} aria-labelledby={titleId} aria-describedby={descId} onchange={(value) => put({ mode: value })} />
			{/snippet}
		</SettingRow>
		<ExpertCacheRow {settings} paging={loaded ? paging : undefined} mark={cacheMark} onSave={(changes) => void put(changes)} onApply={onApplyCache} />
		<SettingRow icon="db" min="developer" title={i18n.t('row.policy')} {...explain('row.policyDesc')} {...marks.row('cache_policy')}>
			{#snippet control({ titleId, descId })}
				<Segmented
					options={[
						{ value: 'hybrid', label: i18n.t('row.policyHybrid') },
						{ value: 'lru', label: i18n.t('row.policyLru') }
					]}
					value={profile.cache_policy}
					labelledby={titleId}
					describedby={descId}
					onchange={(value) => put({ cache_policy: value })}
				/>
			{/snippet}
		</SettingRow>
		<SettingRow icon="grid" min="developer" title={i18n.t('row.slots')} {...explain('row.slotsDesc')} {...marks.row('slots')}>
			{#snippet control({ titleId, descId })}<NumberInput value={profile.slots} min={0} max={4096} auto={0} labelledby={titleId} describedby={descId} onCommit={(value) => put({ slots: value })} />{/snippet}
		</SettingRow>
		<SettingRow icon="lock" min="developer" title={i18n.t('row.dense')} {...explain('row.denseDesc')} {...marks.row('dense_residency')}>
			{#snippet control({ titleId, descId })}
				<Select
					options={[
						{ value: 'auto', label: i18n.t('row.denseAuto') },
						{ value: 'mmap', label: i18n.t('row.denseMmap') },
						{ value: 'resident', label: i18n.t('row.denseResident') },
						{ value: 'locked', label: i18n.t('row.denseLocked') }
					]}
					value={profile.dense_residency}
					aria-labelledby={titleId}
					aria-describedby={descId}
					onchange={(value) => put({ dense_residency: value as ModelProfile['dense_residency'] })}
				/>
			{/snippet}
		</SettingRow>
		<SettingRow icon="layers" min="developer" title={i18n.t('row.pagedLayers')} {...explain('row.pagedLayersDesc')} {...marks.row('paged_layers')}>
			{#snippet control({ titleId, descId })}<NumberInput value={profile.paged_layers} min={0} max={4096} says={{ 0: i18n.t('row.pagedLayersAll') }} labelledby={titleId} describedby={descId} onCommit={(value) => put({ paged_layers: value })} />{/snippet}
		</SettingRow>
		<SettingRow icon="db" min="developer" title={i18n.t('row.ple')} {...explain(ple ? 'row.pleDesc' : 'row.pleNone')} {...marks.row('ple_cache_mib')}>
			{#snippet control({ titleId, descId })}
				<NumberInput value={profile.ple_cache_mib} min={1} max={4096} disabled={!ple} labelledby={titleId} describedby={descId} onCommit={(value) => put({ ple_cache_mib: value })} /><span class="muted">{i18n.t('page.mib')}</span>
			{/snippet}
		</SettingRow>
		<SettingRow icon="drive" min="developer" title={i18n.t('row.direct')} {...explain('row.directDesc')} {...marks.row('io_mode')}>
			{#snippet control({ titleId, descId })}
				<Switch checked={profile.io_mode === 'direct'} aria-labelledby={titleId} aria-describedby={descId} onchange={(event) => put({ io_mode: event.currentTarget.checked ? 'direct' : 'buffered' })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="drive" min="developer" title={i18n.t('row.ioThreads')} {...explain('row.ioThreadsDesc')} {...marks.row('io_threads')}>
			{#snippet control({ titleId, descId })}<NumberInput value={profile.io_threads} min={1} max={128} labelledby={titleId} describedby={descId} onCommit={(value) => put({ io_threads: value })} />{/snippet}
		</SettingRow>
		<SettingRow icon="bolt" min="developer" title={i18n.t('row.overlap')} {...explain('row.overlapDesc')} {...marks.row('overlap')}>
			{#snippet control({ titleId, descId })}
				<Switch checked={profile.overlap === 'on'} aria-labelledby={titleId} aria-describedby={descId} onchange={(event) => put({ overlap: event.currentTarget.checked ? 'on' : 'off' })} />
			{/snippet}
		</SettingRow>
		<SettingRow icon="refresh" min="developer" title={i18n.t('row.prefetch')} {...explain('row.prefetchDesc')} {...marks.row('prefetch')}>
			{#snippet control({ titleId, descId })}
				<Select
					options={[
						{ value: 'off', label: i18n.t('row.prefetchOff') },
						{ value: 'temporal', label: i18n.t('row.prefetchTemporal') }
					]}
					value={profile.prefetch}
					aria-labelledby={titleId}
					aria-describedby={descId}
					onchange={(value) => put({ prefetch: value as ModelProfile['prefetch'] })}
				/>
			{/snippet}
		</SettingRow>
	</SettingGroup>
{/if}

<SettingGroup title={i18n.t('group.engine')} min="advanced">
	<SettingRow icon="cpu" title={i18n.t('row.engine')} {...explain('row.engineDesc')} {...marks.row('worker_engine')}>
		{#snippet control({ titleId, descId })}
			<Select options={engineChoices} value={profile.worker_engine} aria-labelledby={titleId} aria-describedby={descId} onchange={(value) => put({ worker_engine: value })} />
		{/snippet}
	</SettingRow>
	<SettingRow icon="layers" title={i18n.t('row.gpuLayers')} {...explain('row.gpuLayersDesc')} {...marks.row('gpu_layers')}>
		{#snippet control({ titleId, descId })}<NumberInput value={profile.gpu_layers} min={-1} max={4096} says={{ [-1]: i18n.t('row.gpuLayersMost'), 0: i18n.t('row.gpuLayersNone') }} labelledby={titleId} describedby={descId} onCommit={(value) => put({ gpu_layers: value })} />{/snippet}
	</SettingRow>
	<SettingRow icon="db" min="developer" title={i18n.t('row.gpuCache')} {...explain('row.gpuCacheDesc')} {...marks.row('gpu_expert_cache_mib')}>
		{#snippet control({ titleId, descId })}
			<NumberInput value={profile.gpu_expert_cache_mib} min={0} max={262144} says={{ 0: i18n.t('field.off') }} labelledby={titleId} describedby={descId} onCommit={(value) => put({ gpu_expert_cache_mib: value })} /><span class="muted">{i18n.t('page.mib')}</span>
		{/snippet}
	</SettingRow>
	<SettingRow icon="cpu" min="developer" title={i18n.t('row.repack')} {...explain('row.repackDesc')} {...marks.row('cpu_repack')}>
		{#snippet control({ titleId, descId })}
			<Select
				options={[
					{ value: 'auto', label: i18n.t('row.repackAuto') },
					{ value: 'on', label: i18n.t('row.repackOn') },
					{ value: 'off', label: i18n.t('row.repackOff') }
				]}
				value={profile.cpu_repack}
				aria-labelledby={titleId}
				aria-describedby={descId}
				onchange={(value) => put({ cpu_repack: value as ModelProfile['cpu_repack'] })}
			/>
		{/snippet}
	</SettingRow>
</SettingGroup>

<SettingGroup title={i18n.t('group.cache')} min="advanced">
	<SettingRow icon="db" layout="stack" title={i18n.t('row.kv')} {...explain('row.kvDesc')} {...marks.row('cache_type_k', 'cache_type_v')}>
		{#snippet control()}
			<div class="mfields">
				<label class="mf"><span>{i18n.t('row.kvK')}</span><Select options={kvTypes} value={profile.cache_type_k} onchange={(value) => put({ cache_type_k: value })} /></label>
				<label class="mf"><span>{i18n.t('row.kvV')}</span><Select options={kvTypes} value={profile.cache_type_v} onchange={(value) => put({ cache_type_v: value })} /></label>
			</div>
		{/snippet}
	</SettingRow>
	<SettingRow icon="columns" title={i18n.t('row.parallel')} {...explain('row.parallelDesc')} {...marks.row('parallel')}>
		{#snippet control({ titleId, descId })}<NumberInput value={profile.parallel} min={1} max={32} labelledby={titleId} describedby={descId} onCommit={(value) => put({ parallel: value })} />{/snippet}
	</SettingRow>
	<SettingRow icon="db" min="developer" title={i18n.t('row.promptCache')} {...explain('row.promptCacheDesc')} {...marks.row('cache_ram_mib')}>
		{#snippet control({ titleId, descId })}
			<NumberInput value={profile.cache_ram_mib} min={-1} max={1048576} says={{ [-1]: i18n.t('field.noLimit'), 0: i18n.t('field.off') }} labelledby={titleId} describedby={descId} onCommit={(value) => put({ cache_ram_mib: value })} /><span class="muted">{i18n.t('page.mib')}</span>
		{/snippet}
	</SettingRow>
	<SettingRow icon="next" min="developer" title={i18n.t('row.shift')} {...explain('row.shiftDesc')} {...marks.row('context_shift')}>
		{#snippet control({ titleId, descId })}
			<Switch checked={profile.context_shift} aria-labelledby={titleId} aria-describedby={descId} onchange={(event) => put({ context_shift: event.currentTarget.checked })} />
		{/snippet}
	</SettingRow>
	<SettingRow icon="pin" min="developer" title={i18n.t('row.checkpoints')} {...explain('row.checkpointsDesc')} {...marks.row('ctx_checkpoints')}>
		{#snippet control({ titleId, descId })}<NumberInput value={profile.ctx_checkpoints} min={0} max={128} labelledby={titleId} describedby={descId} onCommit={(value) => put({ ctx_checkpoints: value })} />{/snippet}
	</SettingRow>
	<SettingRow icon="refresh" min="developer" title={i18n.t('row.reuse')} {...explain('row.reuseDesc')} {...marks.row('cache_reuse')}>
		{#snippet control({ titleId, descId })}<NumberInput value={profile.cache_reuse} min={0} max={65536} says={{ 0: i18n.t('field.off') }} labelledby={titleId} describedby={descId} onCommit={(value) => put({ cache_reuse: value })} />{/snippet}
	</SettingRow>
</SettingGroup>

<SettingGroup title={i18n.t('group.speed')}>
	<SettingRow icon="bolt" layout="stack" title={i18n.t('spec.title')} {...choice === 'combined' ? { description: i18n.t('spec.descCombined') } : explain(choiceDesc[choice])} {...marks.row('speculative_types', 'mtp_enabled', 'mtp_model')}>
		{#snippet titleExtra()}
			{#if choice === 'mtp' && fit === 'ssd'}<span class="warn-chip"><Icon name="alert" />{i18n.t('row.mtpSlow')}</span>{/if}
		{/snippet}
		{#snippet control({ titleId, descId })}
			<div class="spec">
				{#key specKey}
					<Select options={choiceOptions} value={choice} aria-labelledby={titleId} aria-describedby={descId} onchange={(value) => void chooseSpec(value)} />
				{/key}
				{#if needsFile}
					<div class="input-row">
						<Select options={fileOptions} value={fileValue} aria-label={i18n.t(choice === 'mtp' ? 'spec.source' : 'spec.file')} onchange={(value) => void chooseFile(value)} />
						<Button size="sm" icon="folder" onclick={() => void browseFile()}>{i18n.t('spec.browse')}</Button>
					</div>
					{#if choice === 'draft'}<p class="muted spec-note">{i18n.t('spec.draftChecked')}</p>{/if}
				{:else if choice === 'ngram'}
					<Select options={ngramOptions} value={ngramChoice} aria-label={i18n.t('spec.ngramType')} onchange={(value) => put(speculativeSave([value]))} />
				{/if}
			</div>
		{/snippet}
	</SettingRow>
	<SettingRow icon="bolt" min="developer" layout="stack" title={i18n.t('spec.combineTitle')} {...explain('spec.combineDesc')} {...marks.row('speculative_types', 'mtp_enabled')}>
		{#snippet control()}
			<div class="check-grid">
				<span class="check-sub">{i18n.t('row.specDraft')}</span>
				{#each draftMethods as method (method)}
					{@const locked = method === 'draft-mtp' && mtpLocked}
					<label class="check" class:off={locked} {...tip(locked ? i18n.t('row.mtpUnsupported') : undefined)}><input type="checkbox" checked={methods.includes(method)} disabled={locked} aria-describedby={locked ? 'spec-mtp-off' : undefined} onchange={(event) => toggleMethod(method, event.currentTarget.checked)} /><span>{methodLabel(method)} <bdi class="muted mono">{method}</bdi></span></label>
				{/each}
				{#if mtpLocked}<span class="check-note" id="spec-mtp-off">{i18n.t('row.mtpUnsupported')}</span>{/if}
				<span class="check-sub">{i18n.t('row.specNgram')}</span>
				{#each ngramMethods as method (method)}
					<label class="check"><input type="checkbox" checked={methods.includes(method)} onchange={(event) => toggleMethod(method, event.currentTarget.checked)} /><span>{methodLabel(method)} <bdi class="muted mono">{method}</bdi></span></label>
				{/each}
			</div>
		{/snippet}
	</SettingRow>
	<SettingRow icon="lines" min="developer" layout="stack" title={i18n.t('row.ngram')} {...explain('row.ngramDesc')} {...marks.row('ngram_options')}>
		{#snippet control()}
			<div class="mfields">
				{#each ngramFields as item (item.field)}
					<label class="mf"><span>{i18n.t(item.label)}</span><NumberInput value={ngramValue(profile, item.field)} min={item.min} max={item.max} onCommit={(value) => put({ ngram_options: ngramWrite(profile, item.field, value) })} /></label>
				{/each}
			</div>
		{/snippet}
	</SettingRow>
	<SettingRow icon="file" min="developer" layout="stack" title={i18n.t('row.mtpSettings')} {...explain('row.mtpSettingsDesc')} {...marks.row('mtp_model', 'mtp_draft_tokens', 'mtp_min_tokens', 'mtp_p_min', 'mtp_cache_mib', 'mtp_threads', 'mtp_backend_sampling')}>
		{#snippet control()}
			<div class="mtp-box">
				<div class="mfields">
					<label class="mf"><span>{i18n.t('row.mtpModel')}</span><input class="field mono wide" placeholder={i18n.t('row.mtpModelAuto')} value={profile.mtp_model} onchange={(event) => put({ mtp_model: event.currentTarget.value.trim() })} /></label>
					<label class="mf"><span>{i18n.t('row.mtpMax')}</span><NumberInput value={profile.mtp_draft_tokens} min={1} max={64} onCommit={(value) => put({ mtp_draft_tokens: value })} /></label>
					<label class="mf"><span>{i18n.t('row.mtpMin')}</span><NumberInput value={profile.mtp_min_tokens} min={0} max={64} onCommit={(value) => put({ mtp_min_tokens: value })} /></label>
					<label class="mf"><span>{i18n.t('row.mtpP')}</span><NumberInput value={profile.mtp_p_min} min={0} max={1} decimal onCommit={(value) => put({ mtp_p_min: value })} /></label>
					<label class="mf"><span>{i18n.t('row.mtpCache')}</span><NumberInput value={profile.mtp_cache_mib} min={1} max={65536} onCommit={(value) => put({ mtp_cache_mib: value })} /></label>
					<label class="mf"><span>{i18n.t('row.mtpThreads')}</span><NumberInput value={profile.mtp_threads} min={0} max={128} auto={0} onCommit={(value) => put({ mtp_threads: value })} /></label>
				</div>
				<label class="check"><input type="checkbox" checked={profile.mtp_backend_sampling} onchange={(event) => put({ mtp_backend_sampling: event.currentTarget.checked })} />{i18n.t('row.mtpBackend')}</label>
			</div>
		{/snippet}
	</SettingRow>
</SettingGroup>

{#if model.part}
	{@const kind = partKind(model.part)}
	<SettingGroup title={i18n.t(`group.${kind}`)}>
		<SettingRow icon={kind === 'audio' ? 'mic' : 'eye'} title={i18n.t(`model.add.${kind}`)} description={i18n.t(`model.add.${kind}Desc`, { size: formatBytes(i18n.locale, model.part.size_bytes) })}>
			{#snippet control({ descId })}<PartButton {model} describedby={descId} />{/snippet}
		</SettingRow>
	</SettingGroup>
{/if}

{#if caps.vision || caps.audio}
	{@const sense = caps.vision && caps.audio ? 'both' : caps.audio ? 'audio' : 'vision'}
	<SettingGroup title={i18n.t(`group.${sense}`)}>
		<SettingRow icon={caps.vision ? 'eye' : 'mic'} title={i18n.t(`row.${sense}`)} description={i18n.t(`row.${sense}Desc`, { size: formatBytes(i18n.locale, plan.projector_mib * MIB) })} {...marks.row('vision')}>
			{#snippet control({ titleId, descId })}
				<Switch checked={profile.vision} aria-labelledby={titleId} aria-describedby={descId} onchange={(event) => put({ vision: event.currentTarget.checked })} />
			{/snippet}
		</SettingRow>
		{#if caps.vision}
			<SettingRow icon="photo" min="advanced" title={i18n.t('row.imageTokens')} {...explain('row.imageTokensDesc')} {...marks.row('image_max_tokens')}>
				{#snippet control({ titleId, descId })}<NumberInput value={profile.image_max_tokens} min={0} max={16384} says={{ 0: i18n.t('row.imageTokensAuto') }} labelledby={titleId} describedby={descId} onCommit={(value) => put({ image_max_tokens: value })} />{/snippet}
			</SettingRow>
		{/if}
	</SettingGroup>
{/if}

<!-- How deep it thinks stands above, for a model that thinks. -->
{#if (writes && !canThink) || level.atLeast('advanced')}
<SettingGroup title={i18n.t('group.reasoning')}>
	{#if writes && !canThink}{@render depth()}{/if}
	<SettingRow icon="edit" min="advanced" title={i18n.t('row.knowledgeCutoff')} {...marks.row('knowledge_cutoff')}>
		{#snippet control({ controlId, titleId })}
			<TextField id={controlId} aria-labelledby={titleId} value={profile.knowledge_cutoff ?? ''} maxlength={128} onchange={(event) => put({ knowledge_cutoff: event.currentTarget.value.trim() })} />
		{/snippet}
	</SettingRow>
	<SettingRow icon="clock" min="advanced" title={i18n.t('row.chatContext')} {...explain('row.chatContextDesc')} {...marks.row('chat_context')}>
		{#snippet control({ titleId, descId })}
			<Select options={contextTextChoices} value={profile.chat_context ?? 'auto'} aria-labelledby={titleId} aria-describedby={descId} onchange={(value) => put({ chat_context: value })} />
		{/snippet}
	</SettingRow>
	<SettingRow icon="brain" min="developer" title={i18n.t('row.reasonLevels')} {...explain('row.reasonLevelsDesc')} {...parts.row('levels')}>
		{#snippet control({ controlId, titleId, descId })}
			<TextField id={controlId} aria-labelledby={titleId} aria-describedby={descId} placeholder={i18n.t('row.reasonLevelsAuto')} value={profile.chat_reasoning?.levels?.join(', ') ?? ''} onchange={(event) => {
				const levels = event.currentTarget.value.split(',').map((value) => value.trim()).filter(Boolean);
				void putPart({ levels: levels.length ? levels : undefined });
			}} />
		{/snippet}
	</SettingRow>
	<SettingRow icon="brain" min="developer" title={i18n.t('row.reasonOffValue')} {...parts.row('off')}>
		{#snippet control({ controlId, titleId })}
			<TextField id={controlId} aria-labelledby={titleId} value={profile.chat_reasoning?.off ?? ''} maxlength={64} onchange={(event) => putPart({ off: event.currentTarget.value.trim() })} />
		{/snippet}
	</SettingRow>
	<SettingRow icon="edit" min="developer" title={i18n.t('row.reasonMessage')} {...parts.row('message')}>
		{#snippet control({ controlId, titleId })}
			<TextField id={controlId} aria-labelledby={titleId} value={profile.chat_reasoning?.message ?? ''} maxlength={1024} onchange={(event) => putPart({ message: event.currentTarget.value })} />
		{/snippet}
	</SettingRow>
	{#each (['tokens', 'seconds'] as const) as unit (unit)}
		<SettingRow icon="brain" min="developer" layout="stack" title={i18n.t(unit === 'tokens' ? 'cs.reasonTokenUnit' : 'cs.reasonTimeUnit')} {...explain('row.reasonOverridesDesc')} {...parts.row(unit)}>
			{#snippet control()}
				<div class="mfields">
					{#each budgetLevels as level (level)}
						<label class="mf"><span>{i18n.t(level === 'low' ? 'chat.reasonLow' : level === 'medium' ? 'chat.reasonMedium' : level === 'high' ? 'chat.reasonHigh' : 'chat.reasonMax')}</span>
						<OptionalNumber value={profile.chat_reasoning?.[unit]?.[level] ?? null} placeholder={i18n.t('row.reasonByGeneral')} says={{ [-1]: i18n.t('field.noLimit') }} min={-1} max={2147483} onCommit={(value) => {
							const budgets: Partial<Record<BudgetLevel, number>> = { ...profile.chat_reasoning?.[unit] };
							if (value === null) delete budgets[level];
							else budgets[level] = value;
							void putPart({ [unit]: budgets });
						}} /></label>
					{/each}
				</div>
			{/snippet}
		</SettingRow>
	{/each}
</SettingGroup>
{/if}

<SettingGroup title={i18n.t('group.advanced')} min="developer">
	<SettingRow icon="cpu" title={i18n.t('row.threads')} {...explain('row.threadsDesc')} {...marks.row('inference_threads')}>
		{#snippet control({ titleId, descId })}<NumberInput value={profile.inference_threads} min={0} max={128} auto={0} labelledby={titleId} describedby={descId} onCommit={(value) => put({ inference_threads: value })} />{/snippet}
	</SettingRow>
	<SettingRow icon="grid" title={i18n.t('row.ubatch')} {...explain('row.ubatchDesc')} {...marks.row('ubatch_size')}>
		{#snippet control({ titleId, descId })}<NumberInput value={profile.ubatch_size} min={1} max={profile.batch_size} labelledby={titleId} describedby={descId} onCommit={(value) => put({ ubatch_size: value })} />{/snippet}
	</SettingRow>
	<SettingRow icon="grid" title={i18n.t('row.batch')} {...explain('row.batchDesc')} {...marks.row('batch_size')}>
		{#snippet control({ titleId, descId })}<NumberInput value={profile.batch_size} min={profile.ubatch_size} max={16384} labelledby={titleId} describedby={descId} onCommit={(value) => put({ batch_size: value })} />{/snippet}
	</SettingRow>
	<SettingRow icon="code" layout="stack" title={i18n.t('row.template')} {...explain('row.templateDesc')} {...marks.row('chat_template_file')}>
		{#snippet control({ titleId, descId })}
			<div class="template">
				<div class="input-row">
					{#key templateKey}
						<Select options={templateChoices} value={profile.chat_template_file ? 'file' : 'model'} aria-labelledby={titleId} aria-describedby={descId} onchange={(value) => void chooseTemplate(value)} />
					{/key}
					<Button size="sm" aria-expanded={templateOpen} aria-controls="template-preview" onclick={() => void toggleTemplate()}>{i18n.t(templateOpen ? 'row.templateHide' : 'row.templateShow')}</Button>
				</div>
				{#if templateOpen && template}
					<pre class="res-prev framed" id="template-preview" transition:fold>{template.template || i18n.t('row.templateEmpty')}</pre>
				{/if}
			</div>
		{/snippet}
	</SettingRow>
</SettingGroup>
{/if}

<style>
	.depth { max-width: 360px; }
	.mtp-box, .template, .spec { display: grid; gap: 8px; justify-items: start; }
	.spec .input-row { flex-wrap: wrap; align-items: center; }
	.spec-note { font-size: 13px; margin: 0; }
	.framed { border: 1px solid transparent; border-radius: var(--r-s); max-height: 320px; overflow: auto; background: var(--inner); }
	.mf :global(.select .field) { height: var(--h-m); min-width: 120px; }
	.mf .wide { width: 340px; max-width: 100%; height: var(--h-m); border-radius: var(--r-control); border: 1px solid var(--control-border); background: var(--surface); padding-inline: 12px; }
	.mf .wide:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
</style>
