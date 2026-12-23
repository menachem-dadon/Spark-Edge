<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useChat } from '$lib/features/chat/chat.svelte';
	import { useModelActions } from '$lib/features/models/actions.svelte';
	import { isLoaded, runtimeStatus } from '$lib/features/models/model-info';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import type { Project } from './types';

	// The model of a project does not load by itself, as no model of the chat does. While another one answers, or none, this
	// offers to load it.
	interface Props {
		project: Project;
	}

	let { project }: Props = $props();
	const chat = useChat();
	const live = useLive();
	const i18n = useI18n();
	const toast = useToast();
	const actions = useModelActions();
	const model = $derived(live.library?.models.find((item) => item.id === project.model && item.available && !item.missing));

	async function load() {
		if (!model) return;
		const { id, display_name } = model;
		const state = runtimeStatus(live.models, id);
		if (!isLoaded(state) && state !== 'loading') {
			if (!(await actions.load(model))) return;
			toast.show(i18n.t('chat.modelLoadingFor', { model: display_name }));
		}
		chat.choose(id);
	}
</script>

{#if model && chat.active.state !== 'unknown' && chat.active.id !== model.id}
	<div class="offer" data-project-model>
		<span>{i18n.t('project.modelWanted', { model: model.display_name })}</span>
		<Button size="sm" icon="power" onclick={() => void load()}>{i18n.t('project.modelLoad', { model: model.display_name })}</Button>
	</div>
{/if}

<style>
	.offer { display: grid; justify-items: start; gap: 8px; margin-top: 10px; font-size: 12.5px; line-height: 1.55; color: var(--text-2); }
</style>
