<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { stretching } from '$lib/design-system/stretching.svelte';
	import { tip } from '$lib/design-system/tip';
	import { iconOf, rowValue } from '$lib/features/tools/catalog';
	import { callLabel } from '$lib/features/tools/messages';
	import { useTools } from '$lib/features/tools/tools.svelte';
	import { formatNumber } from '$lib/format';
	import type { MessageKey } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';
	import AttachmentChip from './AttachmentChip.svelte';
	import { useChat } from './chat.svelte';
	import type { ToolCallDelta } from './stream';
	import { isOpen } from './tool-run';
	import type { ChatMessage } from './types';

	// One use of a tool inside an answer (3.24, 3.25, 5.10): what the model asked for, the approval of the user, and the result.
	interface Props {
		call: ToolCallDelta | undefined;
		// The message with the result. Without it the call never started.
		result: ChatMessage | undefined;
		// The answer is being written in this window, so an open call goes on.
		active: boolean;
		full: boolean;
	}

	let { call, result, active, full }: Props = $props();
	const chat = useChat();
	const tools = useTools();
	const i18n = useI18n();
	const uid = $props.id();
	// null: the content follows the setting; a click decides from then on.
	let opened = $state<boolean | null>(null);

	// The search shows a word that is in the result, so the card opens.
	$effect(() => {
		if (result && chat.find.message === result.id) opened = true;
	});

	const info = $derived(result?.tool);
	const name = $derived(info?.name ?? call?.function?.name ?? '');
	// A result without details comes from the old interface, or from an imported file.
	const status = $derived(info?.state ?? (result ? 'done' : 'queued'));
	const waits = $derived(active && status === 'approval');
	const open = $derived(opened ?? (waits || tools.settings.behavior.show_content));
	let body = $state<HTMLElement | null>(null);
	stretching(() => body, () => open);
	const written = $derived(call?.function?.arguments ?? '');
	const value = $derived(rowValue(name, written, info?.row_param, tools.settings.behavior.row_param));
	const label = $derived(callLabel({ name, source: info?.source, title: info?.title }, status === 'done', i18n.t));

	// The arguments, one in a row, so long ones are easy to read before an approval.
	const sent = $derived.by(() => {
		try {
			return JSON.stringify(JSON.parse(written), null, 2);
		} catch {
			return written;
		}
	});

	type View = { key: MessageKey; icon: IconName | 'dot'; tone: 'ok' | 'bad' | 'warn' | 'quiet' };
	const view = $derived.by((): View => {
		if (isOpen(status)) {
			if (!active) return { key: 'call.open', icon: 'alert', tone: 'warn' };
			if (status === 'approval') return { key: 'call.waiting', icon: 'shield', tone: 'warn' };
			if (status === 'running') return { key: 'call.running', icon: 'dot', tone: 'quiet' };
			return { key: 'call.queued', icon: 'clock', tone: 'quiet' };
		}
		switch (status) {
			case 'done':
				return { key: info?.milliseconds === undefined ? 'call.doneShort' : 'call.done', icon: 'check', tone: 'ok' };
			case 'error':
				return { key: info?.milliseconds === undefined ? 'call.failed' : 'call.error', icon: 'alert', tone: 'bad' };
			case 'denied':
				return { key: 'call.denied', icon: 'x', tone: 'quiet' };
			case 'blocked':
				return { key: 'call.blocked', icon: 'x', tone: 'quiet' };
			case 'unknown':
				return { key: 'call.unknown', icon: 'alert', tone: 'warn' };
			case 'custom':
				return { key: 'call.custom', icon: 'info', tone: 'quiet' };
			default:
				return { key: 'call.stopped', icon: 'stop', tone: 'quiet' };
		}
	});
	const seconds = $derived(formatNumber(i18n.locale, (info?.milliseconds ?? 0) / 1000));
	const kindNote = $derived<MessageKey | null>(info?.kind === 'files' ? 'call.kindFiles' : info?.kind === 'act' ? 'call.kindAct' : info?.kind === 'unknown' ? 'call.kindUnknown' : null);
	const returned = $derived(Boolean(result) && !isOpen(status) && status !== 'custom' && status !== 'unknown');

	const decide = (decision: 'yes' | 'always' | 'no') => void chat.decide(result?.id ?? '', decision);
</script>

<div class={['tool', open && 'open']} data-call={status} data-card>
	<button class="tool-card" aria-expanded={open} aria-controls="{uid}-body" {...tip(i18n.t('call.details', { name }))} onclick={() => (opened = !open)}>
		<span class="ti" aria-hidden="true"><Icon name={iconOf(name, info?.source)} /></span><span class="label">{label}</span><code>{value || name}</code>
		<span class={['end', view.tone]}>{#if view.icon === 'dot'}<span class="gen-dot" aria-hidden="true"></span>{:else}<Icon name={view.icon} />{/if}{i18n.t(view.key, { seconds })}</span>
	</button>
	<div class="tool-body" id="{uid}-body" bind:this={body} hidden={!open}>
		{#if value}<div class="part"><code>{name}</code></div>{/if}
		<!-- tabindex: long text scrolls inside, and the keyboard must reach it. -->
		{#if sent.trim() && sent !== '{}'}
			<div class="part">
				<div class="part-name" id="{uid}-sent">{i18n.t('call.sent')}</div>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<pre class={[full && 'full']} tabindex={full ? undefined : 0} aria-labelledby="{uid}-sent">{sent}</pre>
			</div>
		{/if}
		{#if returned}
			<div class="part">
				<div class="part-name" id="{uid}-returned">{i18n.t('call.returned')}</div>
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				{#if result?.content}<pre data-part={result.id} class={[full && 'full']} dir="auto" tabindex={full ? undefined : 0} aria-labelledby="{uid}-returned">{result.content}</pre>{:else}<p class="plain">{i18n.t('call.returnedNothing')}</p>{/if}
			</div>
		{/if}
		{#if status === 'custom'}<p class="plain">{i18n.t('call.customNote')}</p>{/if}
		{#if status === 'unknown'}<p class="plain">{i18n.t('call.unknownNote')}</p>{/if}
	</div>
	{#if waits}
		<div class="approve" role="group" aria-label={i18n.t('call.waiting')}>
			<div class="why"><b>{info?.server_name ? i18n.t('call.askFrom', { server: info.server_name }) : i18n.t('call.ask')}</b>{#if kindNote}{' '}{i18n.t(kindNote)}{/if}</div>
			<div class="inline-actions">
				<Button size="sm" variant="primary" icon="check" onclick={() => decide('yes')}>{i18n.t('call.approve')}</Button>
				{#if chat.canAllowAlways(name)}<Button size="sm" onclick={() => decide('always')}>{i18n.t('call.always')}</Button>{/if}
				<Button size="sm" variant="ghost" onclick={() => decide('no')}>{i18n.t('call.deny')}</Button>
			</div>
		</div>
	{/if}
	{#if result?.extra?.length}
		<div class="files" data-part={result.id}>{#each result.extra as file, index (index)}<AttachmentChip {file} onOpen={() => (chat.openFile = file)} />{/each}</div>
	{/if}
</div>

<style>
	.tool { --card: var(--inner); --edge: 1px solid transparent; margin: 0 0 12px; border-radius: var(--r-s); font-size: 13px; }
	.tool > :last-child { border-radius: 0 0 var(--r-s) var(--r-s); }
	.tool-card { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 44px; padding-block: 8px; padding-inline: 10px 12px; text-align: start; border-radius: var(--r-s) !important; }
	.tool-card:hover { background: var(--btn-hover); }
	.tool-card:focus-visible { outline-offset: -2px; }
	.ti { width: 28px; height: 28px; border-radius: var(--r-s); display: grid; place-items: center; background: var(--accent-soft); color: var(--accent); flex: none; }
	.ti :global(svg.i) { width: 15px; height: 15px; }
	.label { flex: none; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.tool-card code { min-width: 0; padding: 1px 6px; border-radius: var(--r-s); background: var(--surface-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	code { font: 12px var(--font-mono); color: var(--text-2); direction: ltr; unicode-bidi: isolate; }
	.end { margin-inline-start: auto; font-size: 12px; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; flex: none; }
	.end :global(svg.i) { width: 14px; height: 14px; }
	.end.ok { color: var(--success); }
	.end.bad { color: var(--danger); }
	.end.warn { color: var(--warning); }
	.end.quiet { color: var(--text-2); }
	.tool-body { padding: 10px 12px; border-top: 1px solid var(--line-soft); background: transparent; color: var(--text-2); line-height: 1.6; }
	.part + .part { margin-top: 10px; }
	.part-name { font-size: 12px; font-weight: 600; margin-bottom: 2px; }
	pre { margin: 0; font: 12px/1.6 var(--font-mono); direction: ltr; text-align: start; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 260px; overflow: auto; }
	pre[dir="auto"] { direction: inherit; }
	pre.full { max-height: none; }
	.plain { margin: 0; font-size: 13px; }
	.part + .plain { margin-top: 10px; }
	.approve { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px; border-top: 1px solid var(--line-soft); background: transparent; line-height: 1.6; }
	.why { flex: 1 1 260px; background: var(--inner); border: 1px solid transparent; }
	.files { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 12px; border-top: 1px solid var(--line-soft); }
</style>
