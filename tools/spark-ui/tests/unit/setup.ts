import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/svelte';
import { afterEach } from 'vitest';
import { loadMessages } from '$lib/i18n';

// The app loads English only when it is the language of the window.
await loadMessages('en');

// jsdom has no layout or media queries. These stand-ins are enough for the components under test.
if (!window.matchMedia) {
	window.matchMedia = (query: string): MediaQueryList =>
		({
			matches: false,
			media: query,
			onchange: null,
			addEventListener: () => {},
			removeEventListener: () => {},
			addListener: () => {},
			removeListener: () => {},
			dispatchEvent: () => false
		}) as MediaQueryList;
}

afterEach(() => {
	cleanup();
	localStorage.clear();
});
