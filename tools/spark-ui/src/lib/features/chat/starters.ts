import type { IconName } from '$lib/design-system/icons';
import catalog from './starter-catalog.json';
import type { Attachment } from './types';

type Requirement = 'none' | 'document' | 'image';
type Starter = {
	id: string;
	domain: string;
	needs: Requirement;
	icon: IconName;
	he: { title: string; prompt: string };
	en: { title: string; prompt: string };
};

const icons: Record<string, IconName> = {
	science: 'sparkle', code: 'code', writing: 'edit', language: 'lang', home: 'folder',
	math: 'code', nature: 'sparkle', design: 'photo', travel: 'folder', organization: 'check',
	history: 'book', community: 'chat', data: 'file', work: 'check', creativity: 'photo'
};
type CatalogRow = [string, string, Requirement, string, string, string, string];

export const starters: readonly Starter[] = (catalog as CatalogRow[]).map(([id, domain, needs, heTitle, hePrompt, enTitle, enPrompt]) => ({
	id, domain, needs, icon: icons[domain] ?? 'sparkle',
	he: { title: heTitle, prompt: hePrompt }, en: { title: enTitle, prompt: enPrompt }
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
			const recent = new Set(this.#history());
			const domains = new Set<string>();
			const candidates = shuffled(starters.filter((item) => item.needs === 'none' && !recent.has(item.id)), this.random);
			this.#general = candidates.filter((item) => {
				if (domains.has(item.domain)) return false;
				domains.add(item.domain);
				return true;
			}).slice(0, 4);
			this.#remember(this.#general);
		}
		const requirement = inputs.find((input) => input !== 'none');
		if (!requirement) return this.#general;

		let extra = this.#variants.get(requirement);
		if (!extra) {
			const recent = new Set(this.#history());
			const candidates = starters.filter((item) => item.needs === requirement);
			extra = shuffled(candidates.filter((item) => !recent.has(item.id)), this.random)[0];
			if (!extra) return this.#general;
			this.#variants.set(requirement, extra);
			this.#remember([extra]);
		}
		const duplicate = this.#general.findIndex((item) => item.domain === extra.domain);
		const index = duplicate < 0 ? this.#general.length - 1 : duplicate;
		return this.#general.map((item, at) => at === index ? extra : item);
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
