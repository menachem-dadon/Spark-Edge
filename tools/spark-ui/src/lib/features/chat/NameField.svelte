<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import TextField from '$lib/design-system/components/TextField.svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { useChat } from './chat.svelte';

	// The new name of a conversation: in its row of the list, or in the head of the chat when the list is closed. Enter and a press
	// beside it save, and Esc leaves the name as it was.
	interface Props {
		id: string;
		class?: string;
		// The field changes its place on the page, so the end of its focus is not the end of the edit.
		moving?: boolean;
		onDone: () => void;
		// The keyboard ended the edit, so the focus needs a new place.
		onLeave: () => void;
	}

	let { id, class: className, moving = false, onDone, onLeave }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const toast = useToast();
	// The conversation of this edit. The property is empty as soon as the edit ends, and the name is saved after that.
	const target = untrack(() => id);
	const nameNow = () => chat.list.find((item) => item.id === target)?.name ?? '';
	// Only once: the list can change while the user types.
	let text = $state(untrack(() => nameNow() || i18n.t('chat.untitled')));
	let field = $state<HTMLInputElement | null>(null);
	let ended = false;

	// The menu that opened it closes first.
	onMount(() => queueMicrotask(() => field?.select()));

	async function save(byKey: boolean) {
		if (ended) return;
		ended = true;
		const name = text.trim();
		onDone();
		if (name && name !== nameNow()) {
			try {
				await chat.rename(target, name);
			} catch (reason) {
				toast.show(i18n.t('chat.actionFailed', { error: reason instanceof Error ? reason.message : String(reason) }), { tone: 'error' });
			}
		}
		if (byKey) queueMicrotask(onLeave);
	}

	function keydown(event: KeyboardEvent) {
		if (event.key === 'Enter' && !event.isComposing) {
			event.preventDefault();
			void save(true);
		} else if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			ended = true;
			onDone();
			queueMicrotask(onLeave);
		}
	}
</script>

<!-- A name in English keeps its start in sight, and stands at the side of the screen where it stood. -->
<TextField class={className} dir="auto" style="text-align: {i18n.dir === 'rtl' ? 'right' : 'left'}" aria-label={i18n.t('chat.renameLabel')} bind:value={text} bind:ref={field} onkeydown={keydown} onblur={() => !moving && void save(false)} />
