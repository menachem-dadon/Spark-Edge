import { loadMessages } from '$lib/i18n';
import { storedLocale } from '$lib/state/preferences.svelte';

// The texts of the window are here before its first frame.
export async function load(): Promise<void> {
	let storage: Storage | undefined;
	try {
		storage = window.localStorage;
	} catch {
		// Storage can be blocked. The window then starts in Hebrew.
	}
	await loadMessages(storedLocale(storage)).catch(() => undefined);
}
