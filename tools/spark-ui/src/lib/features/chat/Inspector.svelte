<script lang="ts">
	import FloatBar from '$lib/design-system/components/FloatBar.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Late from '$lib/design-system/components/Late.svelte';
	import LevelGate from '$lib/design-system/components/LevelGate.svelte';
	import LevelSlider from '$lib/design-system/components/LevelSlider.svelte';
	import Popover from '$lib/design-system/components/Popover.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { isMoe } from '$lib/features/models/fit';
	import { speedOf } from '$lib/features/models/model-info';
	import { usePrompts } from '$lib/features/prompts/prompts.svelte';
	import type { Prompt } from '$lib/features/prompts/types';
	import { variablesOf } from '$lib/features/prompts/variables';
	import HintedHead from '$lib/features/sampling/HintedHead.svelte';
	import NumberRow from '$lib/features/sampling/NumberRow.svelte';
	import PanelGroup from '$lib/features/sampling/PanelGroup.svelte';
	import ProfileBar from '$lib/features/sampling/ProfileBar.svelte';
	import { useSampling } from '$lib/features/sampling/sampling.svelte';
	import SamplingFields from '$lib/features/sampling/SamplingFields.svelte';
	import { activeProfile, moreKeys, NO_PROFILE, PROFILE_KEY, samplingFields, samplingKeys, samplingOf, type SamplingKey } from '$lib/features/sampling/values';
	import { formatNumber, formatTokens } from '$lib/format';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n, useLevel } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';
	import { usedTokens } from './compaction';
	import { reasoningMenu, type ReasoningCapabilities, type ReasoningProfile } from './reasoning';
	import ReasoningSlider from './ReasoningSlider.svelte';
	import { parseCustom } from './request';
	import type { ChatSettings, ConversationKey } from './settings';

	// The settings of this conversation only. The sampling values stand over its sampling profile until they are saved to it.
	// The others stand over the defaults of Settings > Chat, and the arrow next to a changed one brings its default back.
	interface Props {
		settings: ChatSettings;
		contextSize: number;
		// Closed also while the prompt library or the recycle bin stands in the place of the conversation.
		open: boolean;
		covering: boolean;
		reasoning?: ReasoningCapabilities;
		reasoningProfile?: ReasoningProfile;
		reasoningSaved?: string;
	}

	let { settings, contextSize, open, covering, reasoning, reasoningProfile = {}, reasoningSaved }: Props = $props();
	const chat = useChat();
	const live = useLive();
	const library = usePrompts();
	const profiles = useSampling();
	const i18n = useI18n();
	const level = useLevel();
	const toast = useToast();
	const uid = $props.id();
	const MAX_TOKENS = 8192;

	let schemaBad = $state(false);
	let bars = $state<HTMLElement | null>(null);
	let promptsOpen = $state(false);
	let filling = $state<Prompt | null>(null);
	// A prompt was taken, so the focus goes to the field and not back to the button of the list.
	let taken = false;
	let systemField = $state<HTMLTextAreaElement | null>(null);

	// The fields follow the conversation, and changes from the defaults or another window. What the user types in a field stays
	// when another setting changes.
	const talk = $derived(chat.current?.id);
	const keptSystem = $derived(settings.systemPrompt);
	const keptStop = $derived(settings.stop);
	const keptSchema = $derived(settings.json_schema);
	const fieldOf = (value: string) => (void talk, value);
	let system = $derived(fieldOf(keptSystem));
	let stop = $derived(fieldOf(keptStop));
	let schema = $derived(fieldOf(keptSchema));
	$effect(() => {
		void talk;
		schemaBad = false;
		filling = null;
	});
	$effect(() => {
		if (promptsOpen) void library.load();
	});

	// Before a load it is the model that the next message loads.
	const model = $derived(chat.model || chat.standby);
	const entry = $derived(live.library?.models.find((item) => item.id === model));
	const metrics = $derived(model ? live.metrics?.models[model] : undefined);
	// The experts and the drive show only for a model made of experts (MoE) (8.3.14).
	const moe = $derived(entry !== undefined && isMoe(entry));
	const speed = $derived(speedOf(metrics));
	const used = $derived(usedTokens(chat.path) ?? 0);
	const tokens = (value: number) => formatTokens(i18n.locale, value);

	const overrides = $derived(chat.overrides);
	const own = (key: ConversationKey) => Object.hasOwn(overrides, key);
	const source = (key: ConversationKey) => i18n.t(own(key) ? 'smp.from.chat' : 'smp.from.settings');
	const reset = (key: ConversationKey) => void chat.resetConversationSettings([key]);
	const thinks = $derived(reasoningMenu(reasoning, reasoningProfile).choices.length > 0);

	const profile = $derived(activeProfile(overrides[PROFILE_KEY], entry, profiles));
	const changes = $derived(samplingOf(overrides));
	const setSampling = (key: SamplingKey, value: number | string) => void chat.setConversationSettings({ [key]: value });
	const count = (keys: readonly ConversationKey[]) => {
		const changed = keys.filter(own).length;
		return changed ? i18n.t('smp.changed', { count: changed }) : '';
	};
	const mainKeys = $derived(samplingFields.filter((field) => level.atLeast(field.level)).map((field) => field.key));
	const unsaved = $derived(Object.keys(changes).length);

	function choose(choice: string | undefined) {
		const undo = chat.chooseSampling(choice);
		if (undo) toast.show(i18n.t('smp.switched'), { undo });
	}

	function setSystem(text: string) {
		const before = own('systemPrompt') ? settings.systemPrompt : null;
		const conversation = chat.current;
		void chat.setConversationSettings({ systemPrompt: text });
		filling = null;
		systemField?.focus();
		if (!settings.systemPrompt.trim() || before === null || before === text) return;
		toast.show(i18n.t('smp.systemReplaced'), { undo: () => chat.current === conversation && void chat.setConversationSettings({ systemPrompt: before }) });
	}

	function takePrompt(prompt: Prompt) {
		taken = true;
		promptsOpen = false;
		if (variablesOf(prompt.text).length) filling = prompt;
		else setSystem(prompt.text);
	}

	function promptsClosed(): boolean {
		const field = taken;
		taken = false;
		if (field && !filling) systemField?.focus();
		return field;
	}

	function saveSchema() {
		const text = schema.trim();
		schemaBad = text !== '' && parseCustom(text) === null;
		if (!schemaBad) void chat.setConversationSettings({ json_schema: text });
	}
</script>

<aside id="chat-settings" class="inspector" role={covering && open ? 'dialog' : undefined} aria-modal={covering && open ? true : undefined} aria-label={i18n.t('chat.inspector')} inert={!open} data-away={open ? undefined : 'end'} tabindex="-1">
	<div class="insp-inner">
		<div class="insp-head"><h2>{i18n.t('chat.inspector')}</h2></div>

		<PanelGroup id="profile" title={i18n.t('smp.title')} note={unsaved ? i18n.t('smp.unsaved', { count: unsaved }) : ''}>
			<ProfileBar model={entry} {profile} {changes} {bars} waiting={!entry && profile.kind === 'none' && overrides[PROFILE_KEY] !== NO_PROFILE} onChoose={choose} onSaving={() => chat.savingSampling()} onClear={() => void chat.resetConversationSettings(samplingKeys)} onPut={(values) => void chat.setConversationSettings(values)} />
		</PanelGroup>

		<PanelGroup id="system" title={i18n.t('chat.inspSystem')} note={count(['systemPrompt'])}>
			<div>
				<HintedHead name={i18n.t('smp.systemText')} field="{uid}-system" hint={i18n.t('smp.systemHint')} source={source('systemPrompt')} aboutId="{uid}-system-about" changed={own('systemPrompt')} resetLabel={i18n.t('smp.backDefault')} onReset={() => reset('systemPrompt')} />
				<textarea class="field" id="{uid}-system" aria-describedby="{uid}-system-about" bind:this={systemField} bind:value={system} placeholder={i18n.t('chat.inspSystemPlaceholder')} onchange={() => void chat.setConversationSettings({ systemPrompt: system })}></textarea>
				<Popover label={i18n.t('smp.fromLibrary')} width={320} bind:open={promptsOpen} onCloseFocus={promptsClosed}>
					{#snippet trigger({ props })}<button {...props} type="button" class="text-btn"><Icon name="book" />{i18n.t('smp.fromLibrary')}</button>{/snippet}
					{#if library.error}
						<p class="none">{i18n.t('prompts.failed', { error: library.error })}</p>
					{:else}
						{#each library.list as prompt (prompt.id)}
							<button type="button" class="prompt" onclick={() => takePrompt(prompt)}><bdi>{prompt.name}</bdi><span dir="auto">{prompt.text}</span></button>
						{:else}
							<p class="none">{i18n.t('slash.empty')}</p>
						{/each}
					{/if}
				</Popover>
			</div>
		</PanelGroup>

		<!-- It has its place also before a model loads, and with a model that does not think, so the settings below never move. -->
		<PanelGroup id="thinking" title={i18n.t('smp.thinking')} note={thinks ? count(['reasoning']) : ''}>
			<div class="depth">
				{#if thinks}
					<ReasoningSlider
						{settings}
						caps={reasoning}
						profile={reasoningProfile}
						saved={reasoningSaved}
						own={own('reasoning')}
						started={chat.path.length > 0}
						onChange={(value) => void chat.setConversationSettings({ reasoning: value })}
						onReset={() => reset('reasoning')}
					/>
				{:else}
					<LevelSlider disabled label={i18n.t('chat.reasoningMenu')} stops={[]} value={null} defaultLabel={i18n.t(entry ? 'chat.reasonNone' : 'chat.reasonModel')} defaultHint={i18n.t(entry ? 'chat.reasonNoneHint' : 'smp.byModelHint')} resetLabel="" onChange={() => undefined} onReset={() => undefined} />
				{/if}
			</div>
		</PanelGroup>

		<PanelGroup id="sampling" title={i18n.t('smp.sampling')} note={count(mainKeys)}>
			<SamplingFields part="main" {profile} {changes} onChange={setSampling} onReset={reset} />
		</PanelGroup>

		<PanelGroup id="length" title={i18n.t('smp.lengthStop')} start={false} note={count(level.atLeast('advanced') ? ['max_tokens', 'stop'] : ['max_tokens'])}>
			<NumberRow
				name={i18n.t('smp.maxTokens')}
				term="Max tokens"
				hint={i18n.t('smp.maxTokensHint')}
				value={settings.max_tokens !== null && settings.max_tokens > 0 ? settings.max_tokens : null}
				empty={i18n.t('chat.unlimited')}
				min={1}
				max={1_000_000}
				from={0}
				to={MAX_TOKENS}
				step={256}
				whole
				endless
				source={source('max_tokens')}
				changed={own('max_tokens')}
				resetLabel={i18n.t('smp.backDefault')}
				onChange={(value) => void chat.setConversationSettings({ max_tokens: value === 0 ? null : value })}
				onReset={() => reset('max_tokens')}
			/>
			<LevelGate min="advanced">
				<div>
					<HintedHead name={i18n.t('smp.stop')} field="{uid}-stop" term="Stop strings" hint={i18n.t('chat.stopHint')} source={source('stop')} aboutId="{uid}-stop-about" changed={own('stop')} resetLabel={i18n.t('smp.backDefault')} onReset={() => reset('stop')} />
					<textarea class="field mono short" id="{uid}-stop" aria-describedby="{uid}-stop-about" spellcheck="false" bind:value={stop} onchange={() => void chat.setConversationSettings({ stop })}></textarea>
				</div>
			</LevelGate>
		</PanelGroup>

		<LevelGate min="advanced">
			<PanelGroup id="structured" title={i18n.t('smp.structured')} start={false} note={count(['json_schema'])}>
				<div>
					<HintedHead name={i18n.t('smp.schema')} field="{uid}-schema" term="JSON Schema" hint={i18n.t('chat.jsonSchemaHint')} source={source('json_schema')} aboutId="{uid}-schema-about" changed={own('json_schema')} resetLabel={i18n.t('smp.backDefault')} onReset={() => ((schemaBad = false), reset('json_schema'))} />
					<textarea class={['field', 'mono', schemaBad && 'bad']} id="{uid}-schema" aria-describedby={schemaBad ? `${uid}-schema-bad` : `${uid}-schema-about`} aria-invalid={schemaBad} spellcheck="false" placeholder={'{"type": "object"}'} bind:value={schema} onchange={saveSchema}></textarea>
					{#if schemaBad}<p class="error" id="{uid}-schema-bad" role="alert">{i18n.t('chat.jsonSchemaBad')}</p>{/if}
				</div>
			</PanelGroup>
		</LevelGate>

		<LevelGate min="developer">
			<PanelGroup id="extended" title={i18n.t('smp.extended')} start={false} note={count(moreKeys)}>
				<SamplingFields part="more" {profile} {changes} onChange={setSampling} onReset={reset} />
			</PanelGroup>
		</LevelGate>

		<PanelGroup id="model" title={i18n.t('smp.modelNow')}>
			<div class="insp-model">
				{#if entry}
					<a class="model-link" href="#/models/{encodeURIComponent(entry.id)}"><bdi>{entry.display_name}</bdi><Icon name="next" flip /></a>
				{:else}
					<bdi class="model-link">{model || i18n.t('chat.noModel')}</bdi>
				{/if}
				<div class="ctx-row"><span>{i18n.t('chat.statContext')}</span><bdi>{used ? tokens(used) : i18n.t('chat.statNone')} / {contextSize ? tokens(contextSize) : i18n.t('chat.statNone')}</bdi></div>
				<div class="stat-grid">
					<div class="stat"><div class="k">{i18n.t('chat.statSpeed')}</div><div class="v">{speed ? formatNumber(i18n.locale, speed) : i18n.t('chat.statNone')} <small>{i18n.t('chat.statSpeedUnit')}</small></div></div>
					{#if moe}
						<div class="stat"><div class="k">{i18n.t('chat.statExperts')}</div><div class="v">{metrics?.paging ? Math.round(metrics.paging.cache_hit_rate * 100) : i18n.t('chat.statNone')}<small>%</small></div></div>
						<div class="stat"><div class="k">{i18n.t('chat.statDrive')}</div><div class="v">{metrics?.drive_bytes_per_second !== undefined ? formatNumber(i18n.locale, metrics.drive_bytes_per_second / 1024 / 1024, 0) : i18n.t('chat.statNone')} <small>{'MB/s'}</small></div></div>
					{/if}
				</div>
				<LevelGate min="advanced"><a class="panel-link" href="#/activity">{i18n.t('nav.activity')}</a></LevelGate>
				<a class="panel-link" href="#/settings/chat">{i18n.t('chat.inspGlobalLink')}</a>
				{#if entry}<a class="panel-link" href="#/models/{encodeURIComponent(entry.id)}">{i18n.t('chat.toModelPage')}</a>{/if}
			</div>
		</PanelGroup>
		<FloatBar bind:host={bars} />
	</div>
</aside>

<Late when={filling !== null} load={() => import('$lib/features/prompts/PromptFill.svelte')}>
	{#snippet children({ default: PromptFill })}<PromptFill prompt={filling} anchor={systemField} onClose={() => (filling = null)} onInsert={setSystem} onCloseFocus={() => (systemField?.focus(), true)} />{/snippet}
</Late>

<style>
	.inspector { outline: none; background: var(--layer); border-inline-start: 1px solid var(--border); overflow-x: hidden; overflow-y: auto; min-width: 0; will-change: transform; }
	.insp-inner { --end: calc(18px - var(--bar, 0px)); padding-block: 12px 56px; padding-inline: 18px var(--end); }
	/* The title stays in sight while the settings scroll. */
	.insp-head { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; justify-content: space-between; height: 40px; margin-block: -12px 0; margin-inline: -18px calc(-1 * var(--end)); padding-block: 12px 0; padding-inline: 18px var(--end); box-sizing: content-box; background: var(--layer); }
	.insp-head h2 { font-size: 14px; margin: 0; }
	.insp-model { display: grid; gap: 10px; }
	.model-link { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; font-size: 14px; overflow-wrap: anywhere; }
	.model-link :global(svg) { width: 14px; height: 14px; }
	a.model-link, .panel-link, .text-btn { color: var(--accent); text-decoration: none; }
	a.model-link:hover, .panel-link:hover, .text-btn:hover { text-decoration: underline; }
	.panel-link { justify-self: start; font-size: 13px; font-weight: 600; }
	.text-btn { display: inline-flex; align-items: center; gap: 5px; min-height: 28px; font-size: 12px; font-weight: 600; }
	.text-btn :global(svg.i) { width: 14px; height: 14px; }
	.prompt { display: grid; gap: 2px; width: 100%; padding: 8px 10px; border-radius: var(--r-s); text-align: start; }
	.prompt:hover, .prompt:focus-visible { background: var(--fill-hover); }
	.prompt bdi { font-size: 14px; font-weight: 600; }
	.prompt span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; font-size: 12px; line-height: 1.5; color: var(--text-2); }
	.none { margin: 8px 10px; font-size: 13px; line-height: 1.6; color: var(--text-2); }
	.field { width: 100%; min-height: 88px; margin-top: 6px; padding: 10px 12px; line-height: 1.6; resize: vertical; border-radius: var(--r-control); border: 1px solid var(--control-border); background: var(--surface); transition: border-color var(--m-fast), box-shadow var(--m-fast); }
	.field:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
	.field::placeholder { color: var(--text-2); }
	.field.mono { font-family: var(--font-mono); font-size: 13px; direction: ltr; text-align: start; }
	.field.short { min-height: 60px; }
	.field.bad { border-color: var(--danger); }
	.error { margin: 4px 0 0; font-size: 12px; line-height: 1.5; color: var(--danger); }
	.ctx-row { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; font-size: 12px; color: var(--text-2); font-variant-numeric: tabular-nums; }
	.stat-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 16px; }
	.stat { padding: 6px 0; }
	.stat .k { font-size: 12px; color: var(--text-2); }
	.stat .v { font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; margin-top: 2px; line-height: 1.35; }
	.stat .v small { font-size: 12px; font-weight: 400; color: var(--text-2); }
</style>
