import { loadMessages } from '$lib/i18n';

// The gallery shows both languages side by side.
export const load = (): Promise<void> => loadMessages('en');
