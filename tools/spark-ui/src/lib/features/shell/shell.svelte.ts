import { getContext, setContext } from 'svelte';
import type { OpenedFile } from '$lib/api/types';
import type { ExportTarget } from '$lib/features/export/export';
import type { SettingEntry } from '$lib/features/settings/setting-index';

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
	// The prompt library and the recycle bin open over every screen.
	promptsOpen = $state(false);
	binOpen = $state(false);
	// The sheet of a new project. With a conversation, the conversation moves into the new project.
	projectOpen = $state(false);
	projectFor = $state('');
	// What the export sheet saves, while it is open: a conversation, a project or everything.
	exporting = $state.raw<ExportTarget | null>(null);
	// A setting that a search found, until the settings screen shows it.
	setting = $state.raw<SettingEntry | null>(null);
	// A model file that the user opened from Windows, until its sheet closes.
	openedFile = $state.raw<OpenedFile | undefined>(undefined);

	newProject(conversation = ''): void {
		this.projectFor = conversation;
		this.projectOpen = true;
	}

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
