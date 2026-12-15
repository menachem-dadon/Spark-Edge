import { getContext, setContext } from 'svelte';

// State of the app frame that several parts change: the command palette, opened from the title bar or with Ctrl+K.
export class ShellState {
	paletteOpen = $state(false);
	// A screen can add its item to the title bar, such as the model name on a model page.
	detail = $state<string | undefined>(undefined);
	// The first-run wizard (12.7): it opens by itself on a computer with no models, and again from Settings > General.
	onboardingOpen = $state(false);

	togglePalette(): void {
		this.paletteOpen = !this.paletteOpen;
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
