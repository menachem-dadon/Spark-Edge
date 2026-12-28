import { loadMessages } from '$lib/i18n';
import { opening } from '$lib/state/opening.svelte';
import { storedLocale } from '$lib/state/preferences.svelte';
import type { LayoutLoad } from './$types';

// The texts of the window are here before its first frame, and so is what the frame shows, unless it is late.
export const load: LayoutLoad = async ({ route, untrack }) => {
	let storage: Storage | undefined;
	try {
		storage = window.localStorage;
	} catch {
		// Storage can be blocked. The window then starts in Hebrew.
	}
	// The small window, and the one that shows a file, open without the lists of the main window.
	const first = untrack(() => route.id);
	const screens = first !== '/quick' && !first?.startsWith('/open');
	const opened = opening(screens, [document.fonts.load('1em Heebo', '\u05d0a')]);
	// The bare address only leads to the chats, and the wait is there.
	await Promise.all([loadMessages(storedLocale(storage)).catch(() => undefined), first === '/' ? undefined : opened]);
};
