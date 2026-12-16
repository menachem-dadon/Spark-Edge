// What Settings > Appearance > Model names adds next to a model name (2.6, 2.7).
import type { LibraryModel } from '$lib/api/types';
import { capabilitiesOf, quantOf } from './model-info';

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
		quant: model.metadata?.quant || quantOf(model.path),
		org: orgOf(model.path) || (model.metadata?.repo_owner ?? ''),
		aliases: [...new Set(aliases)].filter((value) => value.toLowerCase() !== shownName.toLowerCase()),
		speculative: capabilitiesOf(model).mtp
	};
}
