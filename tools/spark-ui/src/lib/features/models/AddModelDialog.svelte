<script lang="ts">
	import { api } from '$lib/api/client';
	import type { LibraryState } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import FormField from '$lib/design-system/components/FormField.svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import Dialog from '$lib/design-system/components/Dialog.svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { ModelActions } from './actions.svelte';

	interface Props {
		open: boolean;
		actions: ModelActions;
		// The models that the library did not have before.
		onAdded?: (models: LibraryState['models']) => void;
	}

	let { open = $bindable(false), actions, onAdded }: Props = $props();
	const i18n = useI18n();
	const live = useLive();
	const toast = useToast();

	let path = $state('');
	let scan = $state(true);
	let busy = $state(false);
	// A folder chosen with the folder picker; a typed path may be either, the manager finds out.
	let folder = $state(false);

	$effect(() => {
		if (!open) return;
		path = '';
		folder = false;
		scan = true;
	});

	async function pick(kind: 'file' | 'folder') {
		try {
			const chosen = kind === 'file' ? await api.browseModelFile('model') : await api.browseFolder();
			if (chosen.cancelled || !chosen.path) return;
			path = chosen.path;
			folder = kind === 'folder';
		} catch (reason) {
			actions.error(reason);
		}
	}

	async function add() {
		const target = path.trim();
		if (!target || busy) return;
		busy = true;
		try {
			const before = new Set((live.library?.models ?? []).map((model) => model.id));
			// A folder with the box checked joins the scanned folders; the manager then adds its files too.
			let state: LibraryState;
			const looksLikeFolder = folder || !/\.gguf$/i.test(target);
			if (looksLikeFolder && scan) {
				const result = await api.addModelFolder(target);
				state = await api.getLibrary();
				live.apply('library', state);
				toast.say(i18n.t(result.listed ? 'add.folderListed' : 'add.folderAdded', { count: result.models }));
			} else {
				state = await api.addToLibrary(target);
				live.apply('library', state);
				const added = state.models.filter((model) => !before.has(model.id)).length;
				toast.show(added > 0 ? i18n.t('add.added', { count: added }) : i18n.t('add.none'));
			}
			open = false;
			onAdded?.(state.models.filter((model) => !before.has(model.id)));
		} catch (reason) {
			actions.error(reason);
		} finally {
			busy = false;
		}
	}
</script>

<Dialog bind:open filled={path.trim() !== ''} title={i18n.t('add.title')}>
	{#snippet tile()}<span class="app-tile" aria-hidden="true"><Icon name="folder" /></span>{/snippet}
	<div class="callout info"><Icon name="info" /><div>{i18n.t('add.info')}</div></div>
	<div class="add-opts">
		<button type="button" class="add-opt" onclick={() => void pick('file')}><span class="nm"><Icon name="file" />{i18n.t('add.file')}</span><span class="sub">{i18n.t('add.fileSub')}</span></button>
		<button type="button" class="add-opt" onclick={() => void pick('folder')}><span class="nm"><Icon name="folder" />{i18n.t('add.folder')}</span><span class="sub">{i18n.t('add.folderSub')}</span></button>
	</div>
	<FormField label={i18n.t('add.path')} hint={i18n.t('add.pathHint')}>
		{#snippet children({ id, hintId })}
			<TextField {id} variant="mono" aria-describedby={hintId} placeholder={i18n.t('add.pathPlaceholder')} bind:value={path} oninput={() => (folder = false)} onkeydown={(event) => event.key === 'Enter' && void add()} />
		{/snippet}
	</FormField>
	<label class="check"><input type="checkbox" bind:checked={scan} />{i18n.t('add.scan')}</label>
	{#snippet footer()}
		<Button variant="ghost" onclick={() => (open = false)}>{i18n.t('common.cancel')}</Button>
		<Button variant="primary" disabled={!path.trim() || busy} onclick={() => void add()}>{i18n.t('add.submit')}</Button>
	{/snippet}
</Dialog>
