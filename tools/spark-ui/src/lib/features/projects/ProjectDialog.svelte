<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import Button from '$lib/design-system/components/Button.svelte';
	import FormField from '$lib/design-system/components/FormField.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import LinkButton from '$lib/design-system/components/LinkButton.svelte';
	import Select from '$lib/design-system/components/Select.svelte';
	import Dialog from '$lib/design-system/components/Dialog.svelte';
	import TextArea from '$lib/design-system/components/TextArea.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useChat } from '$lib/features/chat/chat.svelte';
	import { forChat } from '$lib/features/models/model-info';
	import { useShell } from '$lib/features/shell/shell.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { fileKind, readFiles } from './project-files';
	import { useProjects } from './projects.svelte';
	import type { ProjectFileInput } from './types';

	// A new project. It opens over every screen, from the list, the search window and the menu of a conversation.
	const chat = useChat();
	const live = useLive();
	const projects = useProjects();
	const shell = useShell();
	const i18n = useI18n();
	const toast = useToast();

	let name = $state('');
	let instructions = $state('');
	let model = $state('');
	let files = $state.raw<ProjectFileInput[]>([]);
	let problem = $state('');
	let reading = $state(0);
	let saving = $state(false);
	let over = $state(false);
	let picker = $state<HTMLInputElement | null>(null);
	let form = $state<HTMLElement | null>(null);
	// The files of a window that was closed do not go into the next one.
	let opened = 0;

	const models = $derived([
		{ value: '', label: i18n.t('project.modelNone') },
		...(live.library?.models ?? [])
			.filter((item) => forChat(item) && item.available)
			.map((item) => ({ value: item.id, label: item.display_name }))
			.sort((a, b) => a.label.localeCompare(b.label))
	]);

	$effect(() => {
		if (!shell.projectOpen) return;
		untrack(() => {
			opened += 1;
			name = '';
			instructions = '';
			model = '';
			files = [];
			problem = '';
		});
	});

	async function add(chosen: File[]) {
		const own = opened;
		reading += 1;
		try {
			await readFiles(chosen, (key, params) => toast.show(i18n.t(key, params), { tone: 'error' }), (file) => {
				if (own === opened) files = [...files.filter((item) => item.name !== file.name), file];
			});
		} finally {
			reading -= 1;
		}
	}

	function picked(event: Event & { currentTarget: HTMLInputElement }) {
		const chosen = [...(event.currentTarget.files ?? [])];
		event.currentTarget.value = '';
		if (chosen.length) void add(chosen);
	}

	function drop(event: DragEvent) {
		event.preventDefault();
		over = false;
		const chosen = [...(event.dataTransfer?.files ?? [])];
		if (chosen.length) void add(chosen);
	}

	async function removeFile(index: number) {
		files = files.filter((_, at) => at !== index);
		await tick();
		const left = form?.querySelectorAll<HTMLElement>('[data-remove-file]');
		(left?.[Math.min(index, left.length - 1)] ?? form?.querySelector<HTMLElement>('.drop button'))?.focus();
	}

	async function create() {
		if (saving) return;
		problem = '';
		if (!name.trim()) {
			problem = i18n.t('project.needsName');
			form?.querySelector<HTMLElement>('input')?.focus();
			return;
		}
		saving = true;
		const conversation = shell.projectFor;
		try {
			const project = await projects.create({ name: name.trim(), instructions: instructions.trim(), model }, files);
			if (conversation) await chat.move(conversation, project.id);
			shell.projectOpen = false;
			toast.say(i18n.t(conversation ? 'project.createdWith' : 'project.created', { name: project.name }));
			if (!conversation) await goto(`#/chat/project/${project.id}`);
		} catch (reason) {
			problem = i18n.t('chat.actionFailed', { error: reason instanceof Error ? reason.message : String(reason) });
		} finally {
			saving = false;
		}
	}
</script>

<Dialog bind:open={shell.projectOpen} filled={files.length > 0 || reading > 0} title={i18n.t('chat.newProject')}>
	{#snippet tile()}<span class="app-tile" aria-hidden="true"><Icon name="folder" /></span>{/snippet}
	<div class="form" bind:this={form}>
		<div class="about">{i18n.t('project.about')}</div>
		<FormField label={i18n.t('project.name')}>
			{#snippet children({ id })}<TextField {id} maxlength={100} dir="auto" autocomplete="off" placeholder={i18n.t('project.nameExample')} bind:value={name} onkeydown={(event: KeyboardEvent) => event.key === 'Enter' && !event.isComposing && void create()} />{/snippet}
		</FormField>
		<FormField label={i18n.t('project.newInstructions')}>
			{#snippet children({ id })}<TextArea {id} dir="auto" placeholder={i18n.t('project.instructionsExample')} bind:value={instructions} />{/snippet}
		</FormField>
		<FormField label={i18n.t('project.newModel')} hint={i18n.t('project.modelHint')}>
			{#snippet children({ id, hintId })}<Select {id} block aria-describedby={hintId} bind:value={model} options={models} />{/snippet}
		</FormField>
		<div class="fld" role="group" aria-label={i18n.t('project.files')}>
			<span class="lbl">{i18n.t('project.files')}</span>
			{#each files as file, index (file.name)}
				<div class="pfile">
					<Icon name="file" />
					<span class="nm"><bdi>{file.name}</bdi></span>
					<span class="sub">{fileKind(file.name, i18n.t)}</span>
					<IconButton size="sm" icon="x" label={i18n.t('project.fileRemove', { name: file.name })} data-remove-file onclick={() => void removeFile(index)} />
				</div>
			{/each}
			<!-- The keyboard chooses files with the button inside. -->
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div class={['drop', over && 'over']} ondragover={(event) => (event.preventDefault(), (over = true))} ondragleave={() => (over = false)} ondrop={drop}>
				<Icon name="upload" />
				<div>{i18n.t('project.dropHere')} <LinkButton onclick={() => picker?.click()}>{i18n.t('project.choose')}</LinkButton></div>
				<div class="hint" role="status">{reading > 0 ? i18n.t('project.filesReading') : i18n.t('project.dropHint')}</div>
			</div>
			<input bind:this={picker} type="file" multiple hidden data-project-files onchange={picked} />
		</div>
		{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
	</div>
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (shell.projectOpen = false)}>{i18n.t('common.cancel')}</Button>
		<Button variant="primary" data-create-project disabled={saving || reading > 0} onclick={() => void create()}>{i18n.t('project.create')}</Button>
	{/snippet}
</Dialog>

<style>
	.form { display: grid; gap: 14px; }
	.about { color: var(--text-2); font-size: 14px; }
	.fld { display: grid; gap: 6px; }
	.lbl { font-size: 13px; font-weight: 600; }
	.pfile { display: flex; align-items: center; gap: 10px; font-size: 13px; }
	.pfile > :global(svg.i) { width: 15px; height: 15px; color: var(--text-2); flex: none; }
	.pfile .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.pfile .sub { font-size: 12px; color: var(--text-2); }
	.drop { display: grid; justify-items: center; gap: 6px; padding: 20px 16px; border: 1.5px dashed var(--control-border); border-radius: var(--r-m); text-align: center; font-size: 13px; color: var(--text-2); background: var(--layer); }
	.drop > :global(svg.i) { width: 22px; height: 22px; color: var(--accent); }
	.drop.over { border-color: var(--accent); }
	.hint { font-size: 12px; line-height: 1.55; }
	.problem { margin: 0; font-size: 13px; color: var(--danger); }
</style>
