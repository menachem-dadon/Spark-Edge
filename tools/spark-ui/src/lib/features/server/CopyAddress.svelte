<script lang="ts">
	import { onDestroy } from 'svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { copyText } from '$lib/files';
	import { useI18n } from '$lib/state/ui-scope';

	// Copies an address. The button shows a check mark for a moment, as in the chat, instead of a notice over the screen.
	let { url, name }: { url: string; name: string } = $props();
	const i18n = useI18n();
	const toast = useToast();

	const COPIED_MS = 3000;
	let copied = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const label = $derived(i18n.t('server.copyFor', { name }));

	async function copy() {
		if (!(await copyText(url))) return toast.show(i18n.t('server.copyFailed'), { tone: 'error' });
		copied = true;
		clearTimeout(timer);
		timer = setTimeout(() => (copied = false), COPIED_MS);
	}

	onDestroy(() => clearTimeout(timer));
</script>

<span class={['copy', copied && 'done']}>
	<IconButton size="sm" icon={copied ? 'check' : 'copy'} {label} title={label} onclick={() => void copy()} />
	<span class="sr-only" role="status">{copied ? i18n.t('server.copied', { name }) : ''}</span>
</span>

<style>
	.copy { position: relative; display: inline-grid; flex: none; }
	.done :global(.icon-btn) { color: var(--success); }
</style>
