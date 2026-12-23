// The prompts of the library as the manager keeps them (/api/prompts).
export type PromptKind = 'writing' | 'code' | 'translate';

export interface PromptInput {
	name: string;
	// The word after "/" in the message box.
	shortcut: string;
	kind: PromptKind;
	// A word in double braces, such as {{language}}, is filled in at each use.
	text: string;
}

export interface Prompt extends PromptInput {
	id: string;
	// It came with Spark Edge and the user did not change it.
	example: boolean;
	created_at: number;
	revision: number;
}

export interface PromptList {
	prompts: Prompt[];
	revision: number;
	// The library was never filled, so the examples are still to come.
	examples: boolean;
}
