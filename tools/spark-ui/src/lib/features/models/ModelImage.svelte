<script lang="ts">
	import { onDestroy } from 'svelte';
	import { api, ApiError } from '$lib/api/client';
	import type { LibraryModel } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import Sheet from '$lib/design-system/components/Sheet.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { prepareModelImage } from './artwork';

	let { model }: { model: LibraryModel } = $props();
	const i18n = useI18n();
	const live = useLive();
	let open = $state(false);
	let picker = $state<HTMLInputElement>();
	let preview = $state.raw<HTMLCanvasElement | null>(null);
	let previewFrame = $state<HTMLDivElement>();
	let image = $state<Blob | null>(null);
	let busy = $state(false);
	let disposed = false;
	let expected = '';
	let error = $state<'format' | 'size' | 'conflict' | 'save' | 'none'>('none');

	function clearPreview() {
		preview = null;
		image = null;
	}

	onDestroy(() => { disposed = true; });
	$effect(() => { if (preview && previewFrame) previewFrame.replaceChildren(preview); });

	async function pick(event: Event & { currentTarget: HTMLInputElement }) {
		const file = event.currentTarget.files?.[0];
		event.currentTarget.value = '';
		if (!file || busy) return;
		const version = model.user_image ?? '';
		clearPreview();
		error = 'none';
		busy = true;
		try {
			const prepared = await prepareModelImage(file);
			if (disposed) return;
			image = prepared.blob;
			preview = prepared.canvas;
			expected = version;
			open = true;
		} catch (reason) {
			error = reason instanceof Error && reason.message === 'size' ? 'size' : 'format';
		} finally {
			busy = false;
		}
	}

	async function save(removing: boolean) {
		const artwork = removing ? null : image;
		if (busy || (!removing && !artwork)) return;
		busy = true;
		error = 'none';
		try {
			live.apply('library', await api.setModelImage(model.id, removing ? model.user_image ?? '' : expected, artwork));
			clearPreview();
			open = false;
		} catch (reason) {
			error = reason instanceof ApiError && reason.status === 409 ? 'conflict' : 'save';
		} finally {
			busy = false;
		}
	}

	const problem = $derived(error === 'size' ? i18n.t('artwork.size') : error === 'format' ? i18n.t('artwork.format') : error === 'conflict' ? i18n.t('artwork.conflict') : i18n.t('artwork.saveFailed'));
</script>

<div class="artwork">
	<input type="file" accept="image/png,image/jpeg,image/webp" hidden bind:this={picker} onchange={(event) => void pick(event)} />
	<Button size="sm" variant="ghost" icon="photo" disabled={busy} onclick={() => picker?.click()}>{i18n.t(model.user_image ? 'artwork.replace' : 'artwork.upload')}</Button>
	{#if model.user_image}<Button size="sm" variant="ghost" disabled={busy} onclick={() => void save(true)}>{i18n.t('artwork.reset')}</Button>{/if}
	{#if error !== 'none' && !open}<p role="alert">{problem}</p>{/if}
</div>

<Sheet bind:open title={i18n.t('artwork.preview')} onOpenChange={(shown) => { if (!shown && !busy) clearPreview(); }}>
	{#if preview}<div class="preview" role="img" aria-label={i18n.t('artwork.preview')} bind:this={previewFrame}></div>{/if}
	{#if error !== 'none'}<p role="alert">{problem}</p>{/if}
	{#snippet footer()}
		<Button variant="ghost" disabled={busy} onclick={() => { open = false; clearPreview(); }}>{i18n.t('common.cancel')}</Button>
		<Button variant="primary" disabled={busy || !image} onclick={() => void save(false)}>{i18n.t('artwork.save')}</Button>
	{/snippet}
</Sheet>

<style>
	.artwork { display: flex; flex-wrap: wrap; gap: 6px; margin-block-start: 4px; }
	.artwork p { inline-size: 100%; margin: 0; }
	.preview :global(canvas) { display: block; max-inline-size: min(100%, 384px); max-block-size: min(384px, 45vh); object-fit: contain; place-self: center; }
</style>
