<script lang="ts">
	import { onDestroy } from 'svelte';
	import { api, ApiError } from '$lib/api/client';
	import type { LibraryModel } from '$lib/api/types';
	import Button from '$lib/design-system/components/Button.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import Menu from '$lib/design-system/components/Menu.svelte';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import Sheet from '$lib/design-system/components/Sheet.svelte';
	import VendorMark from '$lib/design-system/components/VendorMark.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useLive } from '$lib/state/live.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { prepareModelImage } from './artwork';
	import { makerImage, makerName, userImage, type Vendor } from './vendors';

	let { model, vendor, loaded }: { model: LibraryModel; vendor: Vendor | undefined; loaded: boolean } = $props();
	const i18n = useI18n();
	const live = useLive();
	const toast = useToast();
	let open = $state(false);
	let picker = $state<HTMLInputElement>();
	let preview = $state.raw<HTMLCanvasElement | null>(null);
	let previewFrame = $state<HTMLDivElement>();
	let image = $state<Blob | null>(null);
	let busy = $state(false);
	let disposed = false;
	let expected = '';
	let error = $state('');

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
		error = '';
		busy = true;
		try {
			const prepared = await prepareModelImage(file);
			if (disposed) return;
			image = prepared.blob;
			preview = prepared.canvas;
			expected = version;
			open = true;
		} catch (reason) {
			if (!disposed) toast.show(i18n.t(reason instanceof Error && reason.message === 'size' ? 'artwork.size' : 'artwork.format'), { tone: 'error' });
		} finally {
			busy = false;
		}
	}

	async function save(removing: boolean) {
		const artwork = removing ? null : image;
		if (busy || (!removing && !artwork)) return;
		busy = true;
		error = '';
		try {
			live.apply('library', await api.setModelImage(model.id, removing ? model.user_image ?? '' : expected, artwork));
			clearPreview();
			open = false;
		} catch (reason) {
			const message = i18n.t(reason instanceof ApiError && reason.status === 409 ? 'artwork.conflict' : 'artwork.saveFailed');
			if (open) error = message;
			else if (!disposed) toast.show(message, { tone: 'error' });
		} finally {
			busy = false;
		}
	}
</script>

<div class={['hex-tile', 'lg', 'artwork', loaded && 'live']} title={makerName(model, vendor)}>
	<input type="file" accept="image/png,image/jpeg,image/webp" hidden bind:this={picker} onchange={(event) => void pick(event)} />
	<VendorMark {vendor} image={makerImage(model)} custom={userImage(model)}>
		{#snippet fallbackAction()}
			{#if !model.user_image}
				<IconButton icon="upload" size="sm" class="artwork-action" label={i18n.t('artwork.upload')} title={i18n.t('artwork.upload')} disabled={busy} onclick={() => picker?.click()} />
			{/if}
		{/snippet}
	</VendorMark>
	{#if model.user_image}
		<Menu label={i18n.t('artwork.actions')}>
			{#snippet trigger({ props })}
				<IconButton {...props} icon="dots" size="sm" class="artwork-action" label={i18n.t('artwork.actions')} title={i18n.t('artwork.actions')} disabled={busy} />
			{/snippet}
			<MenuItem icon="upload" onSelect={() => picker?.click()}>{i18n.t('artwork.replace')}</MenuItem>
			<MenuItem icon="refresh" onSelect={() => void save(true)}>{i18n.t('artwork.reset')}</MenuItem>
		</Menu>
	{/if}
</div>

<Sheet bind:open title={i18n.t('artwork.preview')} onOpenChange={(shown) => { if (!shown && !busy) clearPreview(); }}>
	{#if preview}<div class="preview" role="img" aria-label={i18n.t('artwork.preview')} bind:this={previewFrame}></div>{/if}
	{#if error}<p role="alert">{error}</p>{/if}
	{#snippet footer()}
		<Button variant="ghost" disabled={busy} onclick={() => { open = false; clearPreview(); }}>{i18n.t('common.cancel')}</Button>
		<Button variant="primary" disabled={busy || !image} onclick={() => void save(false)}>{i18n.t('artwork.save')}</Button>
	{/snippet}
</Sheet>

<style>
	.artwork { position: relative; }
	.artwork :global(.artwork-action) { position: absolute; inset-inline-end: 0; inset-block-end: 0; border: 1px solid var(--border); background: var(--surface-2); color: var(--text); }
	.artwork :global(.artwork-action:hover) { background: var(--surface); color: var(--accent); }
	.preview :global(canvas) { display: block; max-inline-size: min(100%, 384px); max-block-size: min(384px, 45vh); object-fit: contain; place-self: center; }
</style>
