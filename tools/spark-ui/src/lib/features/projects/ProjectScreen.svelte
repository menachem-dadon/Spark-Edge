<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { ApiError } from '$lib/api/client';
	import Button from '$lib/design-system/components/Button.svelte';
	import ConfirmDialog from '$lib/design-system/components/ConfirmDialog.svelte';
	import Help from '$lib/design-system/components/Help.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import MenuSeparator from '$lib/design-system/components/MenuSeparator.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import TextArea from '$lib/design-system/components/TextArea.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useChat } from '$lib/features/chat/chat.svelte';
	import { focusComposer } from '$lib/features/chat/focus';
	import { whenLabel } from '$lib/features/chat/groups';
	import { forChat } from '$lib/features/models/model-info';
	import { formatTokens } from '$lib/format';
	import { translateParts } from '$lib/i18n';
	import '$lib/i18n/messages/he-help';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useExplain, useI18n, useLevel } from '$lib/state/ui-scope';
	import { fileKind, readFiles } from './project-files';
	import ProjectMeter from './ProjectMeter.svelte';
	import ProjectModelOffer from './ProjectModelOffer.svelte';
	import { useProjects, type ProjectSize } from './projects.svelte';
	import type { Project, ProjectFields, ProjectFile } from './types';

	// One project: its conversations, and the instructions, files and model that all of them share. The message box under it
	// opens a new conversation in the project.
	interface Props {
		project: Project;
		contextSize: number;
	}

	let { project, contextSize }: Props = $props();
	const chat = useChat();
	const live = useLive();
	const projects = useProjects();
	const shell = useShell();
	const i18n = useI18n();
	const explain = useExplain();
	const hint = $derived(explain('project.instructionsHint'));
	const level = useLevel();
	const toast = useToast();
	const uid = $props.id();

	let instructions = $state(untrack(() => project.instructions));
	// The instructions as the user started to change them. A change in another window shows here only when nothing was written.
	let known = untrack(() => project);
	let renaming = $state(false);
	let name = $state('');
	let nameField = $state<HTMLInputElement | null>(null);
	let deleting = $state(false);
	let reading = $state(0);
	let picker = $state<HTMLInputElement | null>(null);
	let filesCard = $state<HTMLElement | null>(null);
	let size = $state.raw<ProjectSize | null>(null);

	const conversations = $derived(chat.list.filter((item) => item.project === project.id).sort((a, b) => b.updated_at - a.updated_at));
	const words = $derived({ now: i18n.t('chat.now'), yesterday: i18n.t('chat.yesterday') });
	const loaded = $derived(chat.active.state === 'loaded' ? chat.active.id : '');
	const models = $derived.by(() => {
		const list = (live.library?.models ?? []).filter((model) => forChat(model) && (model.available || model.id === project.model)).map((model) => ({ value: model.id, label: model.display_name }));
		// A model that left the library stays chosen until the user chooses another one.
		if (project.model && !list.some((item) => item.value === project.model)) list.push({ value: project.model, label: project.model });
		return [{ value: '', label: i18n.t('project.modelNone') }, ...list.sort((a, b) => a.label.localeCompare(b.label))];
	});

	$effect(() => {
		const now = project;
		untrack(() => {
			if (instructions === known.instructions) instructions = now.instructions;
			if (instructions === now.instructions || now.instructions === known.instructions) known = now;
		});
	});

	// Counted again after each change, by the model when it runs.
	$effect(() => {
		const now = project;
		const model = contextSize > 0 ? loaded : '';
		let left = false;
		projects.size(now, model).then(
			(result) => {
				if (!left) size = result;
			},
			() => {
				if (!left) size = null;
			}
		);
		return () => (left = true);
	});

	function failed(reason: unknown) {
		const text = reason instanceof ApiError && reason.status === 409 ? i18n.t('project.changed') : i18n.t('chat.actionFailed', { error: reason instanceof Error ? reason.message : String(reason) });
		toast.show(text, { tone: 'error' });
	}

	async function save(from: Project, changes: Partial<ProjectFields>, done: string) {
		try {
			known = await projects.save(from, changes);
			if (done) toast.say(done);
		} catch (reason) {
			failed(reason);
		}
	}

	function saveInstructions() {
		if (instructions === known.instructions) return;
		void save(known, { instructions }, i18n.t('project.instructionsSaved'));
	}
	// The screen closed with the keyboard, before the field told about its change.
	onDestroy(saveInstructions);

	async function rename() {
		name = project.name;
		renaming = true;
		await tick();
		nameField?.select();
	}

	function saveName() {
		if (!renaming) return;
		renaming = false;
		const text = name.trim();
		if (text && text !== project.name) void save(project, { name: text }, '');
	}

	function nameKey(event: KeyboardEvent) {
		if (event.key !== 'Enter' && event.key !== 'Escape') return;
		event.preventDefault();
		event.stopPropagation();
		if (event.key === 'Enter') saveName();
		else renaming = false;
	}

	export async function addFiles(files: Iterable<File>) {
		const { id } = project;
		let added = 0;
		reading += 1;
		try {
			await readFiles(files, (key, params) => toast.show(i18n.t(key, params), { tone: 'error' }), async (file) => {
				const replaced = projects.find(id)?.files.some((item) => item.name === file.name);
				await projects.addFile(id, file);
				if (replaced) toast.show(i18n.t('project.fileReplaced', { name: file.name }));
				else added += 1;
			});
		} finally {
			reading -= 1;
		}
		if (added) toast.say(i18n.t('project.fileAdded', { count: added }));
	}

	function picked(event: Event & { currentTarget: HTMLInputElement }) {
		const files = [...(event.currentTarget.files ?? [])];
		event.currentTarget.value = '';
		if (files.length) void addFiles(files);
	}

	async function removeFile(file: ProjectFile, index: number) {
		try {
			await projects.removeFile(project.id, file.id);
			toast.say(i18n.t('project.fileRemoved'));
		} catch (reason) {
			failed(reason);
		}
		await tick();
		const left = filesCard?.querySelectorAll<HTMLElement>('[data-remove-file]');
		(left?.[Math.min(index, left.length - 1)] ?? filesCard?.querySelector<HTMLElement>('[data-add-files]'))?.focus();
	}

	async function remove() {
		const { id, name: title } = project;
		// Nothing to save when the screen closes.
		instructions = known.instructions;
		chat.startNew();
		await goto('#/chat');
		try {
			await projects.remove(id);
			toast.say(i18n.t('project.deleted', { name: title }));
		} catch (reason) {
			failed(reason);
		}
	}

	async function startChat() {
		chat.startIn(project.id);
		await goto('#/chat');
		focusComposer();
	}

	function chosen(model: string) {
		const label = models.find((item) => item.value === model)?.label ?? model;
		void save(project, { model }, model ? i18n.t('project.modelSaved', { model: label }) : i18n.t('project.modelCleared'));
	}

	function about(file: ProjectFile) {
		const kind = fileKind(file.name, i18n.t);
		const tokens = size?.byFile[file.id];
		if (tokens === undefined || !level.atLeast('advanced')) return [{ text: kind }];
		return translateParts(i18n.locale, 'project.fileTokens', { kind, tokens: formatTokens(i18n.locale, tokens) });
	}
</script>

<div class="proj" data-project-view={project.id}>
	<div class="proj-inner">
		<div class="proj-head">
			<span class="app-tile on" aria-hidden="true"><Icon name="folder" /></span>
			<div class="grow">
				{#if renaming}
					<TextField aria-label={i18n.t('project.renameLabel')} maxlength={100} dir="auto" bind:value={name} bind:ref={nameField} onkeydown={nameKey} onblur={saveName} />
				{:else}
					<h2><bdi>{project.name}</bdi></h2>
				{/if}
			</div>
			<Button icon="download" data-export-project disabled={conversations.length === 0} onclick={() => (shell.exporting = { kind: 'project', id: project.id })}>{i18n.t('data.export')}</Button>
			<Button variant="primary" icon="plus" data-project-chat onclick={() => void startChat()}>{i18n.t('project.newChat')}</Button>
			<Menu label={i18n.t('project.more')}>
				{#snippet trigger({ props })}<IconButton {...props} icon="dots" label={i18n.t('project.more')} />{/snippet}
				<MenuItem icon="edit" onSelect={() => setTimeout(() => void rename())}>{i18n.t('chat.rename')}</MenuItem>
				<MenuSeparator />
				<MenuItem icon="trash" danger onSelect={() => (deleting = true)}>{i18n.t('project.delete')}</MenuItem>
			</Menu>
		</div>
		<div class="proj-grid">
			<section class="card" aria-labelledby="{uid}-conv">
				<h3><span id="{uid}-conv">{i18n.t('project.conversations')}</span><span class="end">{i18n.t('project.conversationCount', { count: conversations.length })}</span></h3>
				{#each conversations as item (item.id)}
					<a class="sres" href="#/chat/{item.id}">
						<span class="t"><bdi>{item.name || i18n.t('chat.untitled')}</bdi><span class="when">{whenLabel(item.updated_at, Date.now(), i18n.locale, words)}</span></span>
						<span class="snip">{i18n.t('project.messageCount', { count: item.messages })}</span>
					</a>
				{:else}
					<div class="mini-empty">{i18n.t('project.noConversations')}</div>
				{/each}
			</section>
			<div class="stack">
				<div class="card">
					<h3><label for="{uid}-inst">{i18n.t('project.instructions')}</label><Help name={i18n.t('project.instructions')} text={hint.help ?? ''} /></h3>
					<TextArea id="{uid}-inst" rows={4} dir="auto" aria-describedby={hint.short ? `${uid}-inst-hint` : undefined} placeholder={i18n.t('project.instructionsExample')} bind:value={instructions} onchange={saveInstructions} />
					{#if hint.short}<div class="hint" id="{uid}-inst-hint">{hint.short}</div>{/if}
				</div>
				<section class="card" aria-labelledby="{uid}-files" bind:this={filesCard}>
					<h3><span id="{uid}-files">{i18n.t('project.files')}</span>{#if project.files.length}<span class="end">{i18n.t('project.fileCount', { count: project.files.length })}</span>{/if}</h3>
					{#each project.files as file, index (file.id)}
						<div class="pfile">
							<span class="fi" aria-hidden="true"><Icon name="file" /></span>
							<div class="what"><div class="nm"><bdi>{file.name}</bdi></div><div class="sub">{#each about(file) as part, at (at)}{#if part.param === 'kind'}<bdi>{part.text}</bdi>{:else}{part.text}{/if}{/each}</div></div>
							<IconButton size="sm" icon="x" label={i18n.t('project.fileRemove', { name: file.name })} data-remove-file onclick={() => void removeFile(file, index)} />
						</div>
					{:else}
						<div class="mini-empty">{i18n.t('project.noFiles')}</div>
					{/each}
					{#if size && size.total > 0}<ProjectMeter {size} {contextSize} />{/if}
					<div class="inline-actions add">
						<Button size="sm" icon="plus" disabled={reading > 0} data-add-files onclick={() => picker?.click()}>{i18n.t('project.addFiles')}</Button>
						<span class="muted" role="status">{reading > 0 ? i18n.t('project.filesReading') : ''}</span>
					</div>
					<input bind:this={picker} type="file" multiple hidden data-project-files onchange={picked} />
				</section>
				<div class="card">
					<h3><label for="{uid}-model">{i18n.t('project.model')}</label></h3>
					<Select id="{uid}-model" block value={project.model} options={models} aria-describedby="{uid}-model-hint" onchange={chosen} />
					<div class="hint" id="{uid}-model-hint">{i18n.t('project.modelHint')}</div>
					<ProjectModelOffer {project} />
				</div>
			</div>
		</div>
	</div>
</div>
<ConfirmDialog bind:open={deleting} title={i18n.t('project.deleteAsk', { name: project.name })} confirm={i18n.t('project.delete')} onConfirm={() => void remove()}><p>{i18n.t('project.deleteText')}</p></ConfirmDialog>

<style>
	.proj { flex: 1; min-height: 0; overflow: auto; --list-now: inherit; margin-inline-start: calc(-1 * var(--list-now)); padding-inline-start: var(--list-now); }
	.proj-inner { max-width: 940px; margin: 0 auto; padding: 26px 24px 32px; display: grid; gap: 18px; }
	.proj-head { display: flex; align-items: center; gap: 14px; }
	.proj-head .grow { flex: 1; min-width: 0; }
	.proj-head h2 { font: 600 26px/1.3 var(--font-display); margin: 0; overflow-wrap: anywhere; }
	.proj-grid { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 14px; align-items: start; }
	.card h3 .end { margin-inline-start: auto; font-weight: 400; font-size: 13px; color: var(--text-2); }
	.sres { display: grid; gap: 3px; width: calc(100% + 16px); margin-inline: -8px; padding: 8px; border-radius: var(--r-s); text-align: start; color: var(--text); text-decoration: none; }
	.sres:hover { background: var(--fill-hover); }
	.sres .t { display: flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 600; min-width: 0; }
	.sres .t bdi { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.sres .when { font-size: 12px; color: var(--text-2); font-weight: 400; flex: none; }
	.sres .snip { font-size: 13px; color: var(--text-2); line-height: 1.55; }
	.pfile { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 8px 0; font-size: 13px; }
	.pfile + .pfile { border-top: 1px solid var(--line-soft); }
	.pfile .fi { width: 30px; height: 30px; border-radius: var(--r-s); display: grid; place-items: center; background: var(--inner); border: 1px solid transparent; color: var(--text-2); }
	.pfile .fi :global(svg.i) { width: 15px; height: 15px; }
	.pfile .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.pfile .sub { font-size: 12px; color: var(--text-2); }
	.mini-empty { font-size: 13px; color: var(--text-2); padding: 6px 0; line-height: 1.6; }
	.hint { font-size: 12px; color: var(--text-2); margin-top: 6px; line-height: 1.55; }
	.add { margin-top: 12px; font-size: 13px; }
	@media (max-width: 1180px) { .proj-grid { grid-template-columns: minmax(0, 1fr); } }
	@media (max-width: 760px) { .proj-head { flex-wrap: wrap; } }
</style>
