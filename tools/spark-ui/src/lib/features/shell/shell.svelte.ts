import { getContext, setContext } from 'svelte';

export type SearchIn = 'all' | 'conversations';

// State of the app frame that several parts change: the command palette, opened from the title bar or with Ctrl+K.
export class ShellState {
	paletteOpen = $state(false);
	// What the search window looks in: everything, or only the conversations.
	searchIn = $state<SearchIn>('all');
	// A screen can add its item to the title bar, such as the model name on a model page.
	detail = $state<string | undefined>(undefined);
	// The first-run wizard (12.7): it opens by itself on a computer with no models, and again from Settings > General.
	onboardingOpen = $state(false);

	togglePalette(): void {
		this.searchIn = 'all';
		this.paletteOpen = !this.paletteOpen;
	}

	// The search button of the conversation list.
	searchConversations(): void {
		this.searchIn = 'conversations';
		this.paletteOpen = true;
	}
}

const KEY = Symbol('shell');

export function provideShell(shell: ShellState): ShellState {
	setContext(KEY, shell);
	return shell;
}

export function useShell(): ShellState {
	const shell = getContext<ShellState | undefined>(KEY);
	if (!shell) throw new Error('useShell needs the root layout above it.');
	return shell;
}
