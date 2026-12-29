import type { IconName } from '$lib/design-system/icons';
import catalog from './starter-catalog.json';
import type { Attachment } from './types';

type Requirement = 'none' | 'document' | 'image';
type Starter = {
	id: string;
	domain: string;
	needs: Requirement;
	icon: IconName;
	he: { preview: string; prompt: string };
	en: { preview: string; prompt: string };
};

// Three kinds of ideas, by their details. Most are ready to send. With a space as its details an idea waits for the end of its
// sentence, and the cursor stands right after it. With a new line it waits for a text that comes under it, after a ":". The model
// asks questions only where a talk needs them, such as a quiz or a mock interview.
type CatalogRow = [id: string, domain: string, needs: Requirement, icon: IconName, heTitle: string, heDetails: string, enTitle: string, enDetails: string];

const textOf = (title: string, details: string) => {
	if (details === ' ') return { preview: `${title}\u2026`, prompt: `${title} ` };
	if (details === '\n') return { preview: `${title}:`, prompt: `${title}:\n` };
	return { preview: title, prompt: `${title}. ${details}` };
};

export const starters: readonly Starter[] = (catalog as CatalogRow[]).map(([id, domain, needs, icon, heTitle, heDetails, enTitle, enDetails]) => ({
	id, domain, needs, icon,
	he: textOf(heTitle, heDetails),
	en: textOf(enTitle, enDetails)
}));

const HISTORY = 'spark-edge.chat.starter-history';
const HISTORY_LIMIT = 56;

function shuffled<T>(source: readonly T[], random: () => number): T[] {
	const result = [...source];
	for (let index = result.length - 1; index > 0; index--) {
		const other = Math.floor(random() * (index + 1));
		[result[index], result[other]] = [result[other]!, result[index]!];
	}
	return result;
}

export function starterInputs(files: readonly Attachment[]): readonly Requirement[] {
	const inputs: Requirement[] = [];
	if (files.some((file) => file.type === 'image' && file.attachment)) inputs.push('image');
	if (files.some((file) => (file.type === 'pdf' || file.type === 'text') && (file.text || file.attachment || file.pages?.length))) inputs.push('document');
	return inputs;
}

// The chat store retains the same choices when its screen is unmounted. History belongs to the browser profile.
export class StarterDeck {
	#general: Starter[] = [];
	#variants = new Map<Requirement, Starter>();

	constructor(readonly storage: Storage | undefined, readonly random = Math.random) {}

	reset() {
		this.#general = [];
		this.#variants.clear();
	}

	visible(inputs: readonly Requirement[]): readonly Starter[] {
		if (!this.#general.length) {
			const domains = new Set<string>();
			this.#general = this.#candidates('none').filter((item) => {
				if (domains.has(item.domain)) return false;
				domains.add(item.domain);
				return true;
			}).slice(0, 3);
			this.#remember(this.#general);
		}
		const requirement = inputs.find((input) => input !== 'none');
		if (!requirement) return this.#general;

		let extra = this.#variants.get(requirement);
		if (!extra) {
			extra = this.#candidates(requirement)[0];
			if (!extra) return this.#general;
			this.#variants.set(requirement, extra);
			this.#remember([extra]);
		}
		const duplicate = this.#general.findIndex((item) => item.domain === extra.domain);
		const index = duplicate < 0 ? this.#general.length - 1 : duplicate;
		return this.#general.map((item, at) => at === index ? extra : item);
	}

	#candidates(requirement: Requirement): Starter[] {
		const oldestFirst = this.#history().reverse();
		return shuffled(starters.filter((item) => item.needs === requirement), this.random)
			.sort((a, b) => oldestFirst.indexOf(a.id) - oldestFirst.indexOf(b.id));
	}

	#history(): string[] {
		try {
			const value: unknown = JSON.parse(this.storage?.getItem(HISTORY) ?? '[]');
			return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, HISTORY_LIMIT) : [];
		} catch {
			return [];
		}
	}

	#remember(items: readonly Starter[]) {
		try {
			const ids = new Set([...items.map((item) => item.id), ...this.#history()]);
			this.storage?.setItem(HISTORY, JSON.stringify([...ids].slice(0, HISTORY_LIMIT)));
		} catch {
			// The current draft keeps its deck even when storage is unavailable.
		}
	}
}
