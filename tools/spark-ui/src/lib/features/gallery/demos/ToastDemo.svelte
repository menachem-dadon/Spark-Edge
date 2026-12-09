<script lang="ts">
	import Button from '$lib/design-system/components/Button.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useI18n } from '$lib/state/ui-scope';

	const i18n = useI18n();
	const toast = useToast();
</script>

<div class="line">
	<Button icon="copy" onclick={() => toast.show(i18n.t('gallery.toastCopied'))}>{i18n.t('gallery.showToast')}</Button>
	<Button icon="trash" onclick={() => toast.show(i18n.t('gallery.toastDeleted'), { undo: () => toast.show(i18n.t('gallery.toastRestored')) })}>{i18n.t('gallery.showUndoToast')}</Button>
</div>

<style>
	.line { display: flex; flex-wrap: wrap; gap: 8px; }
</style>
