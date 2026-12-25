import type { MessageKey } from '$lib/i18n';
import type { ChatStore } from './chat.svelte';

// The screens beside the conversations that people come back to: the prompt library and the recycle bin. They stand in the place
// of the conversation, and the list stays.
export type ChatPlace = 'prompts' | 'bin';

export const chatPlaces: Record<ChatPlace, { href: string; title: MessageKey }> = {
	prompts: { href: '#/chat/prompts', title: 'chat.prompts' },
	bin: { href: '#/chat/bin', title: 'chat.bin' }
};

export function placeOf(route: string | null | undefined): ChatPlace | null {
	return route === '/chat/prompts' ? 'prompts' : route === '/chat/bin' ? 'bin' : null;
}

// Where their back arrow goes: the address they were opened from. A conversation that was deleted since then is gone, and with
// no address there is the open conversation.
export function wayBack(from: string, chat: Pick<ChatStore, 'current' | 'list' | 'listLoaded'>): string {
	const id = /^#\/chat\/([^/]+)$/.exec(from)?.[1];
	if (id && chat.listLoaded && !chat.list.some((item) => item.id === id)) return '#/chat';
	return from || (chat.current ? `#/chat/${chat.current.id}` : '#/chat');
}
