// The words in double braces inside a prompt, such as {{language}}.
const VARIABLE = /\{\{([^{}]+)\}\}/g;

export interface PromptPart {
	text: string;
	variable: boolean;
}

// The text around its variables, so the library can color them.
export function partsOf(text: string): PromptPart[] {
	const parts: PromptPart[] = [];
	let at = 0;
	for (const match of text.matchAll(VARIABLE)) {
		if (match.index > at) parts.push({ text: text.slice(at, match.index), variable: false });
		parts.push({ text: match[0], variable: true });
		at = match.index + match[0].length;
	}
	if (at < text.length) parts.push({ text: text.slice(at), variable: false });
	return parts;
}

// Each variable once, in the order of the text.
export function variablesOf(text: string): string[] {
	return [...new Set([...text.matchAll(VARIABLE)].map((match) => (match[1] ?? '').trim()))].filter(Boolean);
}

// A variable that got no value stays as it is, so the user sees what is missing.
export function fillPrompt(text: string, values: Readonly<Record<string, string>>): string {
	return text.replace(VARIABLE, (whole, name: string) => values[name.trim()]?.trim() || whole);
}

// The first variable that is still in the text, to select it in the message box.
export function firstVariable(text: string): { from: number; to: number } | null {
	const match = [...text.matchAll(VARIABLE)][0];
	return match ? { from: match.index, to: match.index + match[0].length } : null;
}
