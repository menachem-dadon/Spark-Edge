<script lang="ts">
	import { onDestroy, tick, untrack, type Snippet } from 'svelte';
	import { api } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import type { LogEvent } from '$lib/api/types';
	import BackLink from '$lib/design-system/components/BackLink.svelte';
	import Button from '$lib/design-system/components/Button.svelte';
	import Help from '$lib/design-system/components/Help.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import Waiting from '$lib/design-system/components/Waiting.svelte';
	import { waits } from '$lib/design-system/waiting.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { tip } from '$lib/design-system/tip';
	import { useLive } from '$lib/state/live.svelte';
	import { useExplain, useI18n } from '$lib/state/ui-scope';
	import { clock, day, daysBetween } from '$lib/time';
	import { componentKey, components, detailsOf, eventKey } from './log-events';

	// What happened in Spark Edge, the newest first: crashes, loads, requests and changed settings. Never the text of a message.
	interface Props {
		views: Snippet;
		request: string;
		fromList: boolean;
	}

	let { views, request = $bindable(), fromList }: Props = $props();
	const i18n = useI18n();
	const explain = useExplain();
	const note = $derived(explain('logs.eventsNote'));
	const live = useLive();
	const toast = useToast();
	const STEP = 200;
	const MOST = 2000;

	let events = $state.raw<LogEvent[]>([]);
	let complete = $state(true);
	let loading = $state(true);
	let failed = $state('');
	const wait = waits(() => loading && events.length === 0 && !failed);
	let level = $state<'trace' | 'warn' | 'error'>('trace');
	let component = $state('');
	let model = $state('');
	let query = $state('');
	let limit = $state(STEP);
	// The search asks the manager, so it waits until the typing stops.
	let searched = $state('');
	let timer: ReturnType<typeof setTimeout> | undefined;
	let turn = 0;
	let reading = false;
	let again = false;

	const now = $derived((void events, Date.now()));
	const levels = $derived([
		{ value: 'trace' as const, label: i18n.t('logs.all') },
		{ value: 'warn' as const, label: i18n.t('logs.warnings') },
		{ value: 'error' as const, label: i18n.t('logs.errors') }
	]);
	const partName = (name: string) => {
		const key = componentKey(name);
		return key ? i18n.t(key) : name;
	};
	const parts = $derived([{ value: '', label: i18n.t('logs.everyPart') }, ...components.map((name) => ({ value: name as string, label: partName(name) }))]);
	const modelName = (id: string) => live.library?.models.find((item) => item.id === id)?.display_name ?? id;
	const models = $derived([{ value: '', label: i18n.t('logs.everyModel') }, ...(live.library?.models ?? []).map((item) => ({ value: item.id, label: item.display_name }))]);
	const say = (reason: unknown) => errorText(describeError(reason, i18n.locale));
	const time = (event: LogEvent) => {
		const at = Date.parse(event.ts);
		return (daysBetween(at, now) > 0 ? `${day(i18n.locale, i18n.t, at)} ` : '') + clock(i18n.locale, at, true);
	};

	async function read() {
		if (reading) {
			again = true;
			return;
		}
		reading = true;
		do {
			again = false;
			const mine = turn;
			try {
				const answer = await api.getLogEvents({ level, component, model, rid: request, text: searched, limit });
				if (mine !== turn) continue;
				({ events, complete } = answer);
				failed = '';
			} catch (reason) {
				if (mine === turn) failed = say(reason);
			}
			loading = false;
		} while (again);
		reading = false;
	}

	$effect(() => {
		void [level, component, model, request, searched, limit];
		untrack(() => {
			turn++;
			void read();
		});
	});

	// The live channel says that there are new events.
	const revision = $derived(live.log?.events);
	$effect(() => {
		if (revision !== undefined) untrack(() => void read());
	});

	// One request was chosen in the list of all the events. The way back shows that list at once, at the same place.
	let box = $state<HTMLElement | null>(null);
	let before: { asked: string; events: LogEvent[]; complete: boolean; top: number } | null = null;
	const asked = () => JSON.stringify([level, component, model, searched, limit]);
	function onlyOf(id: string) {
		before = { asked: asked(), events, complete, top: box?.scrollTop ?? 0 };
		request = id;
	}
	function all() {
		const was = before?.asked === asked() ? before : null;
		before = null;
		request = '';
		if (!was) return;
		({ events, complete } = was);
		void tick().then(() => box && (box.scrollTop = was.top));
	}

	function search(value: string) {
		query = value;
		clearTimeout(timer);
		timer = setTimeout(() => (searched = value.trim()), 250);
	}
	onDestroy(() => clearTimeout(timer));

	async function openFolder() {
		try {
			await api.reveal((await api.getLogSessions()).directory);
		} catch (reason) {
			toast.show(say(reason), { tone: 'error' });
		}
	}
</script>

<div class="toolbar">
	{@render views()}
	<Segmented size="sm" options={levels} bind:value={level} label={i18n.t('logs.severity')} />
	<Select class="pick" options={parts} bind:value={component} aria-label={i18n.t('logs.part')} />
	<Select class="pick" options={models} bind:value={model} aria-label={i18n.t('logs.model')} />
	<div class="find"><TextField search bind:value={() => query, search} placeholder={i18n.t('logs.searchEvents')} aria-label={i18n.t('logs.searchEvents')} /></div>
	<div class="end"><Button size="sm" variant="ghost" icon="folder" onclick={() => void openFolder()}>{i18n.t('logs.openFolder')}</Button></div>
</div>
{#if request}
	<div class="only" data-request-filter>
		{#if fromList}<BackLink href="#/activity/requests" label={i18n.t('logs.backToRequest')} />{:else}<BackLink label={i18n.t('logs.backToAll')} onclick={all} />{/if}
		<span>{i18n.t('logs.onlyRequest')} <bdi class="code">{request}</bdi></span>
		{#if fromList}<LinkButton onclick={all}>{i18n.t('logs.everyRequest')}</LinkButton>{/if}
	</div>
{/if}
<!-- The list scrolls inside, and the keyboard must reach it. New events are not read aloud one by one. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="events" role="log" aria-live="off" aria-label={i18n.t('logs.eventsView')} tabindex="0" bind:this={box}>
	{#each events as event, index (event.ts + event.evt + index)}
		{@const title = eventKey(event.evt)}
		{@const details = detailsOf(event)}
		<div class={['ev', event.lvl]} data-event={event.evt}>
			<span class="when">{time(event)}</span>
			<span class="part">{partName(event.cmp)}</span>
			<div class="what">
				<div>
					{#if event.lvl === 'error' || event.lvl === 'warn'}<span class="level">{i18n.t(event.lvl === 'error' ? 'logs.levelError' : 'logs.levelWarning')}</span>{/if}
					{#if title}<strong>{i18n.t(title)}</strong>{/if}
					{#if event.model}<bdi class="model">{modelName(event.model)}</bdi>{/if}
				</div>
				{#if event.msg}<div class="said" dir="auto">{event.msg}</div>{/if}
				{#if details.length > 0 || (event.rid && !request)}
					<div class="more">
						{#each details as detail (detail)}<bdi class="code">{detail}</bdi>{/each}
						{#if event.rid && !request}<LinkButton {...tip(i18n.t('logs.toRequest'))} onclick={() => onlyOf(event.rid ?? '')}><bdi class="code">{event.rid}</bdi></LinkButton>{/if}
					</div>
				{/if}
			</div>
		</div>
	{:else}
		{#if loading && !failed}
			<Waiting text={i18n.t('logs.loading')} shape={wait.stage === 'shape'} kind="rows" count={6} height={56} />
		{:else}
			<p class="none" role="status">{failed ? i18n.t('logs.failed', { error: failed }) : i18n.t('logs.noEvents')}</p>
		{/if}
	{/each}
</div>
{#if !complete && limit < MOST && events.length >= limit}
	<div class="rest"><Button size="sm" onclick={() => (limit = Math.min(MOST, limit + STEP * 2))}>{i18n.t('logs.more')}</Button></div>
{/if}
<p class="muted note">{note.short}{' '}<Help name={note.short ?? ''} text={note.help ?? ''} /></p>

<style>
	.toolbar :global(.pick) { max-width: 200px; font-size: 13px; }
	.toolbar :global(.pick .field) { height: var(--h-m); min-width: 130px; }
	.find { width: 200px; }
	.find :global(.field) { height: var(--h-m); }
	.only { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; margin-bottom: 10px; padding-block: 4px; padding-inline: 6px 14px; border-radius: var(--r-s); background: var(--accent-soft); font-size: 13px; }
	.events { border: 1px solid var(--border); border-radius: var(--r-card); background: var(--surface); max-height: 520px; overflow: auto; scrollbar-gutter: stable; }
	.ev { display: grid; grid-template-columns: 118px 96px minmax(0, 1fr); gap: 12px; padding: 9px 14px; font-size: 13px; border-block-end: 1px solid var(--line-soft); content-visibility: auto; contain-intrinsic-size: auto 56px; }
	.ev:last-child { border-block-end: 0; }
	.ev.error { background: color-mix(in srgb, var(--danger-soft) 60%, transparent); }
	.when { color: var(--text-2); font-variant-numeric: tabular-nums; }
	.part { color: var(--text-2); }
	.level { font-weight: 600; margin-inline-end: 6px; }
	.error .level { color: var(--danger); }
	.warn .level { color: var(--warning); }
	.model { margin-inline-start: 6px; color: var(--text-2); }
	.said { overflow-wrap: anywhere; color: var(--text-2); }
	.more { display: flex; flex-wrap: wrap; gap: 2px 14px; margin-top: 2px; }
	.code { font: 12px/1.6 var(--font-mono); color: var(--text-2); overflow-wrap: anywhere; }
	.none { padding: 36px 24px; text-align: center; color: var(--text-2); margin: 0; }
	.rest { margin-top: 10px; text-align: center; }
	.note { margin: 10px 2px 0; font-size: 13px; }
</style>
