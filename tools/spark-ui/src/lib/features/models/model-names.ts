// What Settings > Appearance > Model names adds next to a model name (2.6, 2.7).
import type { LibraryModel } from '$lib/api/types';
import { capabilitiesOf, quantOf } from './model-info';

// The family is the first word of the name, such as Qwen in "Qwen3 30B A3B" or Gemma in "gemma-3-12b".
export function familyOf(model: Pick<LibraryModel, 'display_name' | 'metadata'>): string {
	const word = /^[A-Za-z]+/.exec(model.metadata?.name?.trim() || model.display_name.trim())?.[0] ?? '';
	return word ? word[0]!.toUpperCase() + word.slice(1) : '';
}

export interface FamilyGroup<T> {
	family: string;
	models: T[];
}

// Models of one family next to each other. A family takes the place of its first model, and keeps the order inside.
export function groupByFamily<T extends Pick<LibraryModel, 'display_name' | 'metadata'>>(models: readonly T[]): FamilyGroup<T>[] {
	const groups = new Map<string, T[]>();
	for (const model of models) {
		const key = familyOf(model).toLowerCase();
		const list = groups.get(key);
		if (list) list.push(model);
		else groups.set(key, [model]);
	}
	return [...groups.values()].map((list) => ({ family: familyOf(list[0]!), models: list }));
}

export function fileNameOf(path: string): string {
	return path.split(/[\\/]/).pop() ?? path;
}

// The organization that published the file, from the folder names that Hugging Face and LM Studio use:
// models--org--repo (the Hugging Face cache) or org/repo-GGUF/file.gguf.
export function orgOf(path: string): string {
	const cache = /models--([^\\/]+?)--[^\\/]+/.exec(path);
	if (cache) return cache[1]!;
	const parts = path.split(/[\\/]/);
	const repo = parts.at(-2) ?? '';
	const org = parts.at(-3) ?? '';
	return /gguf/i.test(repo) && /^[A-Za-z0-9][\w.-]*$/.test(org) && !/^(models?|[A-Za-z]:)$/i.test(org) ? org : '';
}

export interface NameTags {
	quant: string;
	org: string;
	// The other names of the model: its id, the name inside the file and the architecture.
	aliases: string[];
	// Speculative decoding: a draft model or MTP heads that guess the next tokens.
	speculative: boolean;
}

export function nameTags(model: LibraryModel, shownName: string): NameTags {
	const aliases = [model.id, model.metadata?.name ?? '', model.metadata?.architecture ?? ''].map((value) => value.trim()).filter(Boolean);
	return {
		quant: quantOf(model.path),
		org: orgOf(model.path),
		aliases: [...new Set(aliases)].filter((value) => value.toLowerCase() !== shownName.toLowerCase()),
		speculative: capabilitiesOf(model).mtp
	};
}
