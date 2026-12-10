import { redirect } from '@sveltejs/kit';

// The app opens on the chats. With the hash router, app paths live after the #.
export function load(): never {
	redirect(307, '#/chat');
}
