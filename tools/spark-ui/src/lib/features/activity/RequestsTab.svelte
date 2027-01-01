<script lang="ts">
	import { goto } from '$app/navigation';
	import { codeMessage } from '$lib/api/errors';
	import type { RequestRow } from '$lib/api/types';
	import Help from '$lib/design-system/components/Help.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { fold } from '$lib/design-system/motion';
	import { formatBytes, formatNumber } from '$lib/format';
	import { useChat } from '$lib/features/chat/chat.svelte';
	import { sourceName } from '$lib/features/server/server';
	import { useLive } from '$lib/state/live.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import { clock, day, daysBetween, stopwatch } from '$lib/time';
	import { filterRequests, isRunning, phasesOf, pillOf, protocolName, underAnswers, type RequestsLook } from './requests';

	// The last requests: who asked, which model, how long each part took. Never the text of a message.
	interface Props {
		requests: readonly RequestRow[];
		loading: boolean;
		error: string;
		look: RequestsLook;
		onEvents: (id: string) => void;
	}

	let { requests, loading, error, look = $bindable(), onEvents }: Props = $props();
	const i18n = useI18n();
	const explain = useExplain();
	const none = $derived(explain('requests.none'));
	const note = $derived(explain('requests.note'));
	const live = useLive();
	const chat = useChat();

	let now = $state(Date.now());

	const modelName = (id: string) => live.library?.models.find((model) => model.id === id)?.display_name ?? id;
	// Background work for a conversation is its title, the only work of this kind that names one.
	const nameOf = (row: RequestRow) => (row.source.kind === 'helper' && row.conversation ? i18n.t('requests.fromTitle') : sourceName(row.source, i18n.t));
	const list = $derived(underAnswers(requests));
	const shown = $derived(filterRequests(list.rows, look.filter, look.query, (row) => [nameOf(row), row.source.name, modelName(row.model), row.model, row.request_id ?? '']));
	const running = $derived(requests.some((row) => isRunning(row.state)));
	const filters = [
		{ id: 'all', label: 'requests.all' },
		{ id: 'chats', label: 'requests.chats' },
		{ id: 'agents', label: 'requests.agents' },
		{ id: 'errors', label: 'requests.errors' }
	] as const;

	// The time of a running request grows on the screen.
	$effect(() => {
		now = Date.now();
		if (!running) return;
		const timer = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(timer);
	});

	const time = (row: RequestRow) => (daysBetween(row.started_ms, now) > 0 ? `${day(i18n.locale, i18n.t, row.started_ms)} ` : '') + clock(i18n.locale, row.started_ms, true);
	const seconds = (ms: number) => formatNumber(i18n.locale, ms / 1000, ms >= 10000 ? 0 : 1);
	const tokens = (count: number) => formatNumber(i18n.locale, count, 0);
	const conversationName = (id: string) => chat.list.find((item) => item.id === id)?.name ?? '';
	const errorText = (code: string) => codeMessage(code, i18n.locale) ?? code;
</script>

<div class="toolbar">
	<div class="find"><TextField search bind:value={look.query} placeholder={i18n.t('requests.searchPlaceholder')} aria-label={i18n.t('requests.search')} /></div>
	<div class="filters" role="group" aria-label={i18n.t('requests.filters')}>
		{#each filters as item (item.id)}<button type="button" class="filter" aria-pressed={look.filter === item.id} onclick={() => (look.filter = item.id)}>{i18n.t(item.label)}</button>{/each}
	</div>
</div>
{#if error}
	<div class="callout warn" role="alert"><Icon name="alert" /><div>{i18n.t('requests.loadFailed', { error })}</div></div>
{:else if requests.length === 0}
	{#if !loading}<p class="none">{none.short}{' '}<Help name={none.short ?? ''} text={none.help ?? ''} /></p>{/if}
{:else if shown.length === 0}
	<p class="none" role="status">{i18n.t('requests.noMatch')}</p>
{:else}
	<div class="table-card">
		<table class="tbl" data-table="requests">
			<thead>
				<tr>
					<th scope="col">{i18n.t('requests.colTime')}</th><th scope="col">{i18n.t('requests.colSource')}</th><th scope="col">{i18n.t('requests.colModel')}</th><th scope="col" class="n">{i18n.t('requests.colInput')}</th>
					<th scope="col" class="n">{i18n.t('requests.colOutput')}</th><th scope="col" class="n">{i18n.t('requests.colSpeed')}</th><th scope="col" class="n">{i18n.t('requests.colDuration')}</th><th scope="col">{i18n.t('requests.colState')}</th>
				</tr>
			</thead>
			<tbody>
				{#each shown as row (row.id)}
					{@const pill = pillOf(row.state)}
					{@const phases = phasesOf(row, now)}
					{@const live = isRunning(row.state)}
					<tr data-request={row.id}>
						<td><button type="button" class="row-btn" aria-expanded={look.open === row.id} aria-controls="request-{row.id}" aria-label={i18n.t('requests.details', { time: time(row) })} onclick={() => (look.open = look.open === row.id ? null : row.id)}><Icon name="down" />{time(row)}</button></td>
						<td>{nameOf(row)}</td>
						<td><bdi>{modelName(row.model)}</bdi></td>
						<td class="n">{tokens(row.input_tokens)}</td>
						<td class="n">{tokens(row.output_tokens)}</td>
						<td class="n">{row.tokens_per_second ? formatNumber(i18n.locale, row.tokens_per_second) : '-'}</td>
						<td class="n">{stopwatch(phases.total)}</td>
						<td><span class="pill {pill.tone}">{#if live}<span class="gen-dot small"></span>{/if}{i18n.t(pill.key)}</span></td>
					</tr>
					{#if look.open === row.id}
						{@const ahead = list.prepared.get(row.id)}
						<tr class="detail" id="request-{row.id}">
							<td colspan="8">
								<div class="about" transition:fold>
									<div class="line-title">{i18n.t('requests.timeline')}</div>
									{#if phases.total > 0}
										<div class="split" role="img" aria-label={i18n.t('requests.timelineLabel', { queue: seconds(phases.queue), load: seconds(phases.load), read: seconds(phases.read), write: seconds(phases.write) })}>
											{#if phases.queue > 0}<span class="t-queue" style:flex={phases.queue}></span>{/if}
											{#if phases.load > 0}<span class="t-load" style:flex={phases.load}></span>{/if}
											{#if phases.read > 0}<span class="t-comp" style:flex={phases.read}></span>{/if}
											{#if phases.write > 0}<span class="t-wait" style:flex={phases.write}>{i18n.t(live ? 'requests.stillRunning' : 'requests.seconds', { time: seconds(phases.write) })}</span>{/if}
										</div>
									{/if}
									<div class="legend-row">
										<span><span class="sw t-queue"></span>{i18n.t('requests.partQueue', { time: seconds(phases.queue) })}</span>
										{#if phases.load > 0}<span><span class="sw t-load"></span>{i18n.t('requests.partLoad', { time: seconds(phases.load) })}</span>{/if}
										<span><span class="sw t-comp"></span>{i18n.t('requests.partRead', { time: seconds(phases.read) })}</span>
										<span><span class="sw t-wait"></span>{i18n.t('requests.partWrite', { time: seconds(phases.write) })}</span>
									</div>
									<div class="legend-row muted">
										{#if row.error}<span class="bad">{i18n.t('requests.partError', { error: errorText(row.error) })}</span>{/if}
										{#if row.input_tokens > 0}<span>{i18n.t('requests.partCached', { tokens: tokens(row.cached_tokens), percent: Math.round((row.cached_tokens / row.input_tokens) * 100) })}</span>{/if}
										{#if row.drive_bytes !== null}<span>{i18n.t('requests.partDrive', { size: formatBytes(i18n.locale, row.drive_bytes) })}</span>{/if}
										{#if row.tool_calls > 0}<span>{i18n.t('requests.partTools', { count: row.tool_calls })}</span>{/if}
										{#if row.protocol}<span>{i18n.t('requests.partProtocol', { name: protocolName(row.protocol) })}</span>{/if}
									</div>
									{#if ahead}<div class="legend-row muted" data-prepared>{isRunning(ahead.state) ? i18n.t('requests.preparing') : i18n.t(ahead.state === 'done' ? 'requests.prepared' : 'requests.prepareStopped', { time: seconds(ahead.duration_ms), tokens: tokens(Math.max(0, ahead.input_tokens - ahead.cached_tokens)) })}</div>{/if}
									{#if row.request_id}
										<div class="legend-row">
											<span>{i18n.t('requests.id')} <bdi class="rid">{row.request_id}</bdi></span>
											<LinkButton iconEnd="next" onclick={() => onEvents(row.request_id ?? '')}>{i18n.t('requests.events')}</LinkButton>
										</div>
									{/if}
									{#if row.conversation && conversationName(row.conversation)}
										<div class="legend-row">
											<span>{i18n.t(row.source.kind === 'helper' ? 'requests.titleFor' : 'requests.conversation', { name: conversationName(row.conversation) })}</span>
											<LinkButton iconEnd="next" onclick={() => void goto(`#/chat/${encodeURIComponent(row.conversation)}`)}>{i18n.t('requests.openConversation')}</LinkButton>
										</div>
									{/if}
								</div>
							</td>
						</tr>
					{/if}
				{/each}
			</tbody>
		</table>
	</div>
	<p class="muted note">{note.short}{' '}<Help name={note.short ?? ''} text={note.help ?? ''} /></p>
{/if}

<style>
	.find { width: 280px; }
	.filters { display: flex; gap: 8px; flex-wrap: wrap; }
	.line-title { font-weight: 600; margin-bottom: 6px; }
	/* The room above and under the details belongs to the part that opens, so it opens with them. */
	.about { padding-block: 10px; }
	.detail .split { margin-top: 0; }
	.gen-dot.small { width: 7px; height: 7px; }
	.rid { font: 12px/1.6 var(--font-mono); }
	.bad { color: var(--danger); }
	.none { padding: 48px 24px; text-align: center; color: var(--text-2); margin: 0; }
	.note { margin: 10px 2px 0; font-size: 13px; }
</style>
