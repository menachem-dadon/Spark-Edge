// The prompt library for the whole window. The manager keeps it, so every window shows the same prompts.
import { getContext, setContext } from 'svelte';
import { api, ApiError } from '$lib/api/client';
import { foldSearch } from '$lib/features/chat/search';
import type { LiveState } from '$lib/state/live.svelte';
import type { Prompt, PromptInput, PromptKind, PromptList } from './types';

export type PromptFilter = 'all' | 'mine' | PromptKind;

const input = ({ name, shortcut, kind, text }: PromptInput): PromptInput => ({ name, shortcut, kind, text });

// The shortcut inside a sentence. The two marks around it keep the "/" at its start, also when the sentence runs the other way.
export function slashed(shortcut: string): string {
	return `${String.fromCodePoint(0x2068)}/${shortcut}${String.fromCodePoint(0x2069)}`;
}

// A shortcut is one word. When the user writes none it is the first word of the name.
export function shortcutFrom(shortcut: string, name: string): string {
	return (shortcut.trim() || (name.trim().split(/\s+/)[0] ?? '')).replace(/\//g, '').replace(/\s+/g, '-');
}

export function filterPrompts(list: readonly Prompt[], filter: PromptFilter, query: string): Prompt[] {
	const wanted = foldSearch(query.trim());
	return list.filter((prompt) => (filter === 'all' || (filter === 'mine' ? !prompt.example : prompt.kind === filter)) && (!wanted || foldSearch(`${prompt.name} ${prompt.shortcut} ${prompt.text}`).includes(wanted)));
}

// For "/" in the message box: the shortcuts that start with the letters, then the names that have a word that does.
export function suggestPrompts(list: readonly Prompt[], query: string): Prompt[] {
	const wanted = foldSearch(query);
	const byShortcut = (prompt: Prompt) => foldSearch(prompt.shortcut).startsWith(wanted);
	const byWord = (prompt: Prompt) => foldSearch(prompt.name).split(/\s+/).some((word) => word.startsWith(wanted));
	return [...list.filter(byShortcut), ...list.filter((prompt) => !byShortcut(prompt) && byWord(prompt))];
}

export class PromptStore {
	list = $state<Prompt[]>([]);
	loaded = $state(false);
	error = $state('');
	#revision = -1;
	#reading: Promise<void> | null = null;

	constructor(
		readonly live: LiveState,
		// The examples in the language of the window. They come in once, when the library was never filled.
		readonly examples: () => PromptInput[]
	) {}

	// Reads the library when it is needed, and again after another window changed it.
	load(again = false): Promise<void> {
		if (!again && this.loaded && this.#revision === this.live.prompts) return Promise.resolve();
		if (this.#reading) {
			// The read that runs now may have started before the last change.
			const wanted = this.live.prompts;
			return this.#reading.then(() => (this.#revision < wanted ? this.load() : undefined));
		}
		this.#reading = this.#read().finally(() => (this.#reading = null));
		return this.#reading;
	}

	async #read(): Promise<void> {
		try {
			let result: PromptList = await api.getPrompts();
			if (result.examples) result = await api.addExamplePrompts(this.examples());
			this.list = result.prompts;
			this.#revision = result.revision;
			this.loaded = true;
			this.error = '';
		} catch (reason) {
			this.error = reason instanceof Error ? reason.message : String(reason);
		}
	}

	// The prompt that has this shortcut already.
	takenBy(shortcut: string, ownId = ''): Prompt | undefined {
		const wanted = foldSearch(shortcut);
		return this.list.find((prompt) => prompt.id !== ownId && foldSearch(prompt.shortcut) === wanted);
	}

	async create(prompt: PromptInput): Promise<Prompt> {
		const saved = await api.createPrompt(input(prompt));
		this.list = [saved, ...this.list];
		return saved;
	}

	async save(id: string, prompt: PromptInput, revision: number): Promise<Prompt> {
		const saved = await api.savePrompt(id, input(prompt), revision);
		this.list = this.list.map((item) => (item.id === id ? saved : item));
		return saved;
	}

	async remove(prompt: Prompt): Promise<void> {
		try {
			await api.deletePrompt(prompt.id);
		} catch (reason) {
			// Another window deleted it a moment ago.
			if (!(reason instanceof ApiError) || reason.status !== 404) throw reason;
		}
		this.list = this.list.filter((item) => item.id !== prompt.id);
	}

	// The same prompt again, in its place in the list.
	async restore(prompt: Prompt): Promise<void> {
		const saved = await api.createPrompt(prompt);
		this.list = [...this.list.filter((item) => item.id !== saved.id), saved].sort((a, b) => b.created_at - a.created_at);
	}
}

const KEY = Symbol('prompts');

export function setPrompts(store: PromptStore): PromptStore {
	setContext(KEY, store);
	return store;
}

export function usePrompts(): PromptStore {
	const store = getContext<PromptStore | undefined>(KEY);
	if (!store) throw new Error('usePrompts needs the root layout above it.');
	return store;
}
