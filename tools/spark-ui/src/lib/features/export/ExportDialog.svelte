<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { api } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Segmented from '$lib/design-system/components/Segmented.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import Dialog from '$lib/design-system/components/Dialog.svelte';
	import { lasting } from '$lib/design-system/lasting.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useChat } from '$lib/features/chat/chat.svelte';
	import type { Conversation } from '$lib/features/chat/types';
	import { useProjects } from '$lib/features/projects/projects.svelte';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import { closeCode, describe, type ExportDirection, type ExportFormat } from './document';
	import { drawDiagram, runExport } from './export';
	import { exportWords } from './words';

	// Saves a conversation, a project or everything as a file to read, print or edit (15.18). It opens over every screen.
	const chat = useChat();
	const live = useLive();
	const projects = useProjects();
	const shell = useShell();
	const i18n = useI18n();
	const scope = useUiScope();
	const toast = useToast();
	const uid = $props.id();

	type What = 'conversation' | 'project' | 'all';
	const FORMATS: readonly ExportFormat[] = ['md', 'pdf', 'docx'];
	const NAMES = { md: 'Markdown', pdf: 'PDF', docx: 'Word' } as const;
	// The preview shows the start of the conversation: this many messages, and this many letters of each.
	const PREVIEW_PARTS = 2;
	const PREVIEW_LETTERS = 420;

	let what = $state<What>('conversation');
	let format = $state<ExportFormat>('pdf');
	let direction = $state<ExportDirection>('auto');
	let engine = $state(true);
	let thinking = $state(false);
	let files = $state(true);
	let progress = $state<{ done: number; total: number } | null>(null);
	let sample = $state.raw<Conversation | null>(null);
	let preview = $state<{ text?: string; html?: string } | null>(null);
	let formats = $state<HTMLElement | null>(null);
	let controller: AbortController | null = null;

	const kept = lasting(() => shell.exporting);
	const target = $derived(kept.value);
	const conversation = $derived(target?.kind === 'conversation' ? target.id : '');
	const project = $derived(projects.find(target?.kind === 'project' ? target.id : chat.list.find((item) => item.id === conversation)?.project));
	const choices = $derived([
		...(conversation ? [{ value: 'conversation' as const, label: i18n.t('export.conversation') }] : []),
		...(project ? [{ value: 'project' as const, label: i18n.t('export.project') }] : []),
		{ value: 'all' as const, label: i18n.t('export.all') }
	]);
	const chosen = $derived.by(() => {
		if (what === 'conversation') return chat.list.filter((item) => item.id === conversation);
		const list = what === 'project' ? chat.list.filter((item) => item.project === project?.id) : [...chat.list];
		return list.sort((a, b) => b.updated_at - a.updated_at);
	});
	const first = $derived(chosen[0]?.id ?? '');
	const title = $derived(what === 'conversation' ? chosen[0]?.name || i18n.t('chat.untitled') : what === 'project' ? (project?.name ?? '') : i18n.t('export.allName', { date: new Date().toISOString().slice(0, 10) }));
	const words = $derived(exportWords(i18n, scope.dir, (id) => live.library?.models.find((item) => item.id === id)?.display_name ?? id));
	const options = $derived({ direction, engine, thinking, files });
	const userMarkdown = $derived(chat.defaults?.userMarkdown !== false);

	$effect.pre(() => {
		const opened = shell.exporting;
		untrack(() => {
			if (!opened) return;
			what = opened.kind;
			format = 'pdf';
			direction = 'auto';
			engine = files = true;
			thinking = false;
			progress = null;
			// The conversation may have grown since the last time.
			sample = null;
		});
	});

	$effect(() => {
		const id = target ? first : '';
		if (sample?.id === id) return;
		sample = null;
		if (!id) return;
		let current = true;
		api.getConversation(id).then((found) => current && (sample = found), () => {});
		return () => (current = false);
	});

	$effect(() => {
		if (!sample) {
			preview = null;
			return;
		}
		const document = describe(sample, options, words);
		const parts = document.parts.slice(0, PREVIEW_PARTS).map((part) => {
			const cut = (text: string) => (text.length > PREVIEW_LETTERS ? closeCode(`${text.slice(0, PREVIEW_LETTERS).trimEnd()}...`) : text);
			return { ...part, text: cut(part.text), thinking: cut(part.thinking) };
		});
		const start = { ...document, parts };
		const kind = format;
		const page = { direction, files, userMarkdown, draw: drawDiagram };
		let current = true;
		const write = kind === 'md'
			? import('./to-markdown').then(({ toMarkdown }) => ({ text: toMarkdown(start, words, files ? (file) => file.name : () => undefined) }))
			: import('./to-html').then(async ({ conversationHtml }) => ({ html: await conversationHtml(start, words, page) }));
		void write.then((result) => current && (preview = result));
		return () => (current = false);
	});

	function key(event: KeyboardEvent) {
		const forward = event.key === 'ArrowDown' || event.key === (scope.dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight');
		const back = event.key === 'ArrowUp' || event.key === (scope.dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft');
		if (!forward && !back) return;
		event.preventDefault();
		const next = (FORMATS.indexOf(format) + (forward ? 1 : FORMATS.length - 1)) % FORMATS.length;
		format = FORMATS[next]!;
		formats?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
	}

	function stop() {
		controller?.abort();
		controller = null;
		progress = null;
	}

	function close() {
		stop();
		shell.exporting = null;
	}
	onDestroy(() => controller?.abort());

	async function start() {
		const { signal } = (controller = new AbortController());
		const count = chosen.length;
		progress = { done: 0, total: count };
		try {
			const items = chosen.map((item) => ({ id: item.id, folder: what === 'all' ? (projects.find(item.project)?.name ?? '') : '' }));
			const result = await runExport({ format, options, words, items, single: what === 'conversation', name: title, userMarkdown }, (done, total) => (progress = { done, total }), signal);
			const { path } = result;
			const parts = [
				result.done === 0 ? '' : result.printed ? i18n.t('export.printed') : i18n.t(what === 'conversation' ? 'export.saved' : 'export.savedMany', { name: result.name, count: result.done }),
				result.failed ? i18n.t('data.exportFailedSome', { count: result.failed }) : '',
				result.missing ? i18n.t('data.missingFiles', { count: result.missing }) : ''
			].filter(Boolean);
			toast.show(parts.join(' '), { ...(result.failed ? { tone: 'error' as const } : {}), ...(path ? { action: { label: i18n.t('export.show'), run: () => void api.reveal(path) } } : {}) });
			if (!signal.aborted) close();
		} catch (reason) {
			if (!signal.aborted) toast.show(i18n.t('data.exportFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
		} finally {
			if (controller?.signal === signal) progress = null;
		}
	}
</script>

<Dialog open={shell.exporting !== null} size="large" filled={progress !== null} title={i18n.t(`export.${what}Title`)} onOpenChange={(open) => !open && close()}>
	{#snippet tile()}<span class="app-tile" aria-hidden="true"><Icon name="download" /></span>{/snippet}
	<fieldset class="form" disabled={progress !== null}>
		{#if choices.length > 1}
			<div class="fld"><span class="lbl" id="{uid}-what">{i18n.t('export.what')}</span><Segmented labelledby="{uid}-what" options={choices} bind:value={what} /></div>
		{/if}
		<div class="fld">
			<span class="lbl" id="{uid}-format">{i18n.t('export.format')}</span>
			<div bind:this={formats} class="fmt-grid" role="radiogroup" tabindex="-1" aria-labelledby="{uid}-format" onkeydown={key}>
				{#each FORMATS as item (item)}
					<button type="button" class="fmt" role="radio" aria-checked={format === item} tabindex={format === item ? 0 : -1} data-format={item} onclick={() => (format = item)}><Icon name="file" /><span class="nm">{NAMES[item]}</span><span class="sub">{i18n.t(`export.${item}Hint`)}</span></button>
				{/each}
			</div>
			{#if what !== 'conversation'}<div class="hint">{i18n.t(format === 'pdf' ? 'export.manyPdf' : what === 'project' ? 'export.manyProject' : 'export.manyAll', { count: chosen.length })}</div>{/if}
		</div>
		<div class="fld">
			<span class="lbl">{i18n.t('export.preview')}</span>
			<div class="doc-preview">
				{#if preview?.text !== undefined}
					<pre class="md-prev">{preview.text}</pre>
				{:else if preview?.html !== undefined}
					<!-- Cleaned by markdown.ts, as the messages of the chat. -->
					<div class="doc-page" inert>{@html preview.html}</div>
				{:else}
					<p class="hint" role="status">{i18n.t(first ? 'export.previewWait' : 'export.nothing')}</p>
				{/if}
			</div>
		</div>
		<div class="fld">
			<label class="lbl" for="{uid}-dir">{i18n.t('export.direction')}</label>
			<Select id="{uid}-dir" bind:value={direction} options={[{ value: 'auto', label: i18n.t('export.auto') }, { value: 'rtl', label: i18n.t('export.rtl') }, { value: 'ltr', label: i18n.t('export.ltr') }]} disabled={format === 'md' || progress !== null} aria-describedby="{uid}-dir-hint" />
			<div class="hint" id="{uid}-dir-hint">{i18n.t(format === 'md' ? 'export.directionMd' : 'export.directionHint')}</div>
		</div>
		<div class="checks">
			<label class="check"><input type="checkbox" bind:checked={engine} />{i18n.t('export.engine')}</label>
			<label class="check"><input type="checkbox" bind:checked={thinking} />{i18n.t('export.thinking')}</label>
			<label class="check"><input type="checkbox" bind:checked={files} /><span>{i18n.t('export.files')}<span class="hint">{i18n.t(format === 'md' ? 'export.filesMd' : 'export.filesDocument')}</span></span></label>
		</div>
	</fieldset>
	{#if progress}<p class="working" role="status"><span class="gen-dot" aria-hidden="true"></span>{progress.done < progress.total ? i18n.t('data.exporting', progress) : i18n.t('export.writing')}</p>{/if}
	{#snippet footer()}
		<Button variant="ghost" onclick={progress ? stop : close}>{i18n.t(progress ? 'export.stop' : 'common.cancel')}</Button>
		<Button variant="primary" icon="download" data-export-go disabled={progress !== null || chosen.length === 0} onclick={() => void start()}>{i18n.t('data.export')}</Button>
	{/snippet}
</Dialog>

<style>
	.form { display: grid; gap: 14px; margin: 0; padding: 0; border: 0; min-width: 0; }
	.fld { display: grid; gap: 6px; justify-items: start; }
	.fld > :global(*) { max-width: 100%; }
	.lbl { font-size: 13px; font-weight: 600; }
	.hint { font-size: 12px; color: var(--text-2); line-height: 1.55; margin: 0; }
	.fmt-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; width: 100%; }
	.fmt { display: grid; gap: 2px; justify-items: start; align-content: start; padding: 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); text-align: start; transition: border-color var(--m-fast) var(--ease), box-shadow var(--m-fast) var(--ease); }
	.fmt:hover { border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); }
	.fmt[aria-checked="true"] { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
	.fmt :global(svg.i) { width: 18px; height: 18px; color: var(--accent); margin-block-end: 6px; }
	.fmt .nm { font-weight: 600; font-size: 13.5px; }
	.fmt .sub { font-size: 12px; color: var(--text-2); }
	.doc-preview { display: grid; place-items: center; width: 100%; padding: 16px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface-2); }
	.md-prev { width: 100%; max-height: 300px; overflow: hidden; margin: 0; padding: 14px 16px; border-radius: 8px; background: var(--surface); border: 1px solid var(--border); font: 12px/1.7 var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; unicode-bidi: plaintext; text-align: start; color: var(--text); }
	/* A sheet of paper: white in both themes. */
	.doc-page { width: 100%; max-width: 380px; height: 300px; overflow: hidden; padding-block: 22px 16px; padding-inline: 24px; border-radius: 6px; background: #FFFFFF; color: #252B36; box-shadow: var(--shadow-sm); font-size: 11px; line-height: 1.65; overflow-wrap: anywhere; }
	.doc-page :global(h1) { margin: 0; font-size: 15px; }
	.doc-page :global(.body :is(h1, h2, h3, h4, h5, h6)) { margin-block: 6px 2px; margin-inline: 0; font-size: 12px; }
	.doc-page :global(p) { margin-block: 0 6px; margin-inline: 0; }
	.doc-page :global(.about) { color: #5F6A7D; font-size: 10.5px; border-bottom: 1px solid #DDE1E8; padding-block-end: 8px; margin-block-end: 8px; }
	.doc-page :global(.msg) { margin-block-end: 8px; }
	.doc-page :global(.who) { font-weight: 700; margin: 0; }
	.doc-page :global(.plain) { white-space: pre-wrap; }
	.doc-page :global(pre) { direction: ltr; text-align: start; margin-block: 0 6px; margin-inline: 0; white-space: pre-wrap; background: #F3F5F8; border-radius: 4px; padding-block: 6px; padding-inline: 8px; }
	.doc-page :global(code) { font: 10.5px/1.5 var(--font-mono); }
	.doc-page :global(:is(.eng, .names, .think)) { color: #5F6A7D; font-size: 10.5px; }
	.doc-page :global(:is(ul, ol)) { margin-block: 0 6px; margin-inline: 0; padding-inline: 18px 0; }
	.doc-page :global(table) { border-collapse: collapse; }
	.doc-page :global(:is(th, td)) { border: 1px solid #CDD3DC; padding-block: 2px; padding-inline: 6px; text-align: start; }
	.doc-page :global(img), .doc-page :global(svg) { max-width: 100%; max-height: 90px; height: auto; }
	.doc-page :global(a) { color: #0067A6; }
	.checks { display: grid; gap: 10px; }
	.checks .hint { display: block; }
	.working { display: flex; align-items: center; gap: 8px; margin-block: 14px 0; margin-inline: 0; font-size: 13px; }
</style>
