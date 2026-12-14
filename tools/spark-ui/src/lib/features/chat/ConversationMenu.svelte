<script lang="ts">
	import { goto } from '$app/navigation';
	import MenuItem from '$lib/design-system/components/MenuItem.svelte';
	import MenuSeparator from '$lib/design-system/components/MenuSeparator.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import type { MessageKey } from '$lib/i18n';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';

	// The actions of one conversation, in the list row menu, its right-click menu and the chat head (3.31).
	// Moving to a project, duplicating, compacting and exporting come in wave UI-11 and say so.
	interface Props {
		id: string;
		pinned: boolean;
		onRename: (id: string) => void;
	}

	let { id, pinned, onRename }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const toast = useToast();

	function failed(reason: unknown) {
		toast.show(i18n.t('chat.actionFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
	}

	async function pin() {
		try {
			await chat.pin(id, !pinned);
			toast.show(i18n.t(pinned ? 'chat.unpinnedToast' : 'chat.pinnedToast'));
		} catch (reason) {
			failed(reason);
		}
	}

	async function remove() {
		const wasOpen = chat.current?.id === id;
		try {
			await chat.remove(id);
		} catch (reason) {
			failed(reason);
			return;
		}
		if (wasOpen) void goto('#/chat');
		toast.show(i18n.t('chat.deleted'), {
			undo: () => {
				chat
					.restore(id)
					.then(() => toast.show(i18n.t('chat.restored')))
					.catch(failed);
			}
		});
	}

	const soon = (key: MessageKey) => toast.show(i18n.t('cmd.soonToast', { name: i18n.t(key), wave: 'UI-11' }));
</script>

<MenuItem icon="edit" onSelect={() => onRename(id)}>{i18n.t('chat.rename')}</MenuItem>
<MenuItem icon="pin" onSelect={() => void pin()}>{i18n.t(pinned ? 'chat.unpin' : 'chat.pin')}</MenuItem>
<MenuItem icon="folder" hint={i18n.t('chat.soon')} onSelect={() => soon('chat.move')}>{i18n.t('chat.move')}</MenuItem>
<MenuItem icon="branch" hint={i18n.t('chat.soon')} onSelect={() => soon('chat.duplicate')}>{i18n.t('chat.duplicate')}</MenuItem>
<MenuItem icon="layers" hint={i18n.t('chat.soon')} onSelect={() => soon('chat.compact')}>{i18n.t('chat.compact')}</MenuItem>
<MenuItem icon="download" hint={i18n.t('chat.soon')} onSelect={() => soon('chat.export')}>{i18n.t('chat.export')}</MenuItem>
<MenuSeparator />
<MenuItem icon="trash" danger onSelect={() => void remove()}>{i18n.t('chat.delete')}</MenuItem>
