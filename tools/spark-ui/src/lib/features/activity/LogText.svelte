<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import { api, logUrl } from '$lib/api/client';
	import { describeError, errorText } from '$lib/api/errors';
	import type { LogSession } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import Waiting from '$lib/design-system/components/Waiting.svelte';
	import { waits } from '$lib/design-system/waiting.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { saveLink } from '$lib/files';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { moment } from '$lib/time';
	import { filterLog, LogReader, sessionTime, type LogFilter, type LogLine } from './logs';

	// The text log of the engine and the manager, one session at a time. The running session grows while it is on the screen.
	let { views }: { views: Snippet } = $props();
	const i18n = useI18n();
	const live = useLive();
	const toast = useToast();
	// More lines than this slow the page down, and the download has all of them.
	const MAX_LINES = 4000;

	let sessions = $state.raw<LogSession[]>([]);
	let directory = $state('');
	let session = $state('');
	let lines = $state.raw<LogLine[]>([]);
	let loading = $state(true);
	let earlier = $state(false);
	let failed = $state('');
	const wait = waits(() => loading && !failed);
	let filter = $state<LogFilter>('all');
	let query = $state('');
	let follow = $state(true);
	let view = $state<HTMLElement | null>(null);

	let reader = new LogReader();
	let next = 0;
	// Reads go one after another, and a change of session drops the one that runs.
	let turn = 0;
	let reading = false;
	let again = false;

	const shown = $derived(filterLog(lines, filter, query));
	const options = $derived(
		sessions.map((item) => {
			const started = sessionTime(item.name);
			const when = started ? moment(i18n.locale, i18n.t, started) : item.name;
			return { value: item.name, label: item.current ? i18n.t('logs.current', { when }) : when };
		})
	);
	const levels = $derived([
		{ value: 'all' as const, label: i18n.t('logs.all') },
		{ value: 'warn' as const, label: i18n.t('logs.warnings') },
		{ value: 'err' as const, label: i18n.t('logs.errors') }
	]);
	const say = (reason: unknown) => errorText(describeError(reason, i18n.locale));

	async function loadSessions() {
		const list = await api.getLogSessions();
		sessions = list.sessions;
		directory = list.directory;
		return list.sessions.find((item) => item.current)?.name ?? list.sessions[0]?.name ?? '';
	}

	async function read() {
		if (reading) {
			again = true;
			return;
		}
		reading = true;
		const mine = turn;
		try {
			do {
				again = false;
				const name = session;
				const part = await api.getLog(name, next > 0 ? next : undefined);
				if (mine !== turn) break;
				if (next === 0) earlier = part.offset > 0;
				// The first line of a part from the middle of the file is not whole.
				const text = next === 0 && part.offset > 0 ? part.content.slice(part.content.indexOf('\n') + 1) : part.content;
				next = part.next_offset;
				const added = reader.read(text);
				if (added.length > 0) lines = [...lines, ...added].slice(-MAX_LINES);
				if (part.next_offset < part.total_size && part.content) again = true;
			} while (again);
			if (mine === turn) failed = '';
		} catch (reason) {
			if (mine === turn) failed = say(reason);
		} finally {
			reading = false;
			loading = false;
		}
		if (mine !== turn) void read();
	}

	function show(name: string) {
		session = name;
		turn++;
		next = 0;
		reader = new LogReader(sessionTime(name));
		lines = [];
		earlier = false;
		loading = true;
		void read();
	}

	$effect(() => {
		loadSessions().then(
			(current) => (current ? show(current) : (loading = false)),
			(reason: unknown) => ([failed, loading] = [say(reason), false])
		);
	});

	// The live channel says that the running log has new lines, or that a new session started.
	$effect(() => {
		const log = live.log;
		if (!log) return;
		untrack(() => {
			if (!session) return;
			if (!sessions.some((item) => item.name === log.session)) void loadSessions().then((current) => follow && show(current), () => undefined);
			else if (log.session === session) void read();
		});
	});

	$effect(() => {
		void shown;
		if (!follow) return;
		void tick().then(() => view?.scrollTo({ top: view.scrollHeight }));
	});

	async function openFolder() {
		try {
			await api.reveal(directory);
		} catch (reason) {
			toast.show(say(reason), { tone: 'error' });
		}
	}

	function download() {
		saveLink(logUrl(session));
		toast.show(i18n.t('logs.downloaded'));
	}
</script>

<div class="toolbar">
	{@render views()}
	<Select class="pick" {options} bind:value={() => session, show} aria-label={i18n.t('logs.session')} />
	<Segmented size="sm" options={levels} bind:value={filter} label={i18n.t('logs.severity')} />
	<div class="find"><TextField search bind:value={query} placeholder={i18n.t('logs.search')} aria-label={i18n.t('logs.search')} /></div>
	<div class="end">
		<label class="check"><input type="checkbox" bind:checked={follow} />{i18n.t('logs.follow')}</label>
		<Button size="sm" icon="download" disabled={!session} onclick={download}>{i18n.t('logs.download')}</Button>
		<Button size="sm" variant="ghost" icon="folder" disabled={!directory} onclick={() => void openFolder()}>{i18n.t('logs.openFolder')}</Button>
	</div>
</div>
{#if earlier}<p class="muted earlier">{i18n.t('logs.earlier')}</p>{/if}
<!-- The text scrolls inside, and the keyboard must reach it. New lines are not read aloud one by one. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="logview" bind:this={view} role="log" aria-live="off" aria-label={i18n.t('logs.view')} tabindex="0">
	{#each shown as line (line.id)}
		<div class={['ll', line.level === 'WARN' && 'warn', line.level === 'ERROR' && 'err']}><span class="lt">{line.time}</span><span class="lv">{line.level}</span><span class="lm">{line.text}</span></div>
	{:else}
		<div class="message" dir={i18n.dir}>
			{#if loading && !failed}<Waiting text={i18n.t('logs.loading')} shape={wait.stage === 'shape'} count={8} />{:else}{failed ? i18n.t('logs.failed', { error: failed }) : i18n.t('logs.noMatch')}{/if}
		</div>
	{/each}
</div>

<style>
	.toolbar :global(.pick) { font-size: 13px; }
	.toolbar :global(.pick .field) { height: var(--h-m); min-width: 220px; }
	.find { width: 220px; }
	.find :global(.field) { height: var(--h-m); }
	.check { align-items: center; }
	.earlier { margin: 0 2px 8px; font-size: 13px; }
	.logview { direction: ltr; text-align: start; font: 13px/1.75 var(--font-mono); background: var(--inner); border: 1px solid transparent; border-radius: var(--r-s); padding: 10px 0; max-height: 470px; overflow: auto; scrollbar-gutter: stable; }
	.ll { display: grid; grid-template-columns: 104px 58px minmax(0, 1fr); gap: 10px; padding-inline: 14px; content-visibility: auto; contain-intrinsic-size: auto 22px; }
	.ll:hover { background: var(--fill-hover); }
	.lm { overflow-wrap: anywhere; }
	.lt { color: var(--text-2); }
	.lv { font-weight: 600; color: var(--text-2); }
	.ll.warn .lv { color: var(--warning); }
	.ll.err .lv { color: var(--danger); }
	.ll.err { background: color-mix(in srgb, var(--danger-soft) 60%, transparent); }
	.message { padding-inline: 14px; font-family: var(--font); }
</style>
