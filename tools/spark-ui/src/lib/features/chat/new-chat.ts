import { goto } from '$app/navigation';
import type { ChatStore } from './chat.svelte';
import { focusComposer } from './focus';

// An empty conversation with the focus in its message box: from the list, and from the head when the list is closed.
export function openNewChat(chat: ChatStore): void {
	chat.startNew();
	void goto('#/chat').then(() => focusComposer());
}

// A new comparison of two models, with the focus in its message box.
export function openCompare(chat: ChatStore): void {
	chat.compare.start();
	void goto('#/chat').then(() => focusComposer());
}
