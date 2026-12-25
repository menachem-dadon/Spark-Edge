<script lang="ts">
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import { useCopied } from '$lib/design-system/copied.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { copyText } from '$lib/files';
	import { useI18n } from '$lib/state/ui-scope';

	// Copies an address. The button shows a check mark for a moment, as in the chat, instead of a notice over the screen.
	let { url, name }: { url: string; name: string } = $props();
	const i18n = useI18n();
	const toast = useToast();

	const copied = useCopied();
	const label = $derived(i18n.t('server.copyFor', { name }));

	async function copy() {
		if (!(await copyText(url))) return toast.show(i18n.t('server.copyFailed'), { tone: 'error' });
		copied.mark();
	}

</script>

<span class={['copy', copied.icon() === 'check' && 'done']}>
	<IconButton size="sm" icon={copied.icon()} {label} title={label} onclick={() => void copy()} />
	<span class="sr-only" role="status">{copied.icon() === 'check' ? i18n.t('server.copied', { name }) : ''}</span>
</span>

<style>
	.copy { position: relative; display: inline-grid; flex: none; }
	.done :global(.icon-btn) { color: var(--success); }
</style>
