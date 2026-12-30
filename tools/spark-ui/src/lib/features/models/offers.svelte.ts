// The cards of Discover: what the user chose in each one, and its list of files, which comes from Hugging Face when it is needed.
import { api, ApiError } from '$lib/api/client';
import type { Catalog } from '$lib/api/types';
import type { FitView } from './fit';
import { judged, offerOfCatalog, preferred, type Computer, type Offer, type OfferFile, type SavedModel } from './offers';

export type PartKind = 'vision' | 'mtp';

export interface VersionView extends OfferFile {
	view: FitView;
	speed?: number;
	best: boolean;
}

export class OfferCard {
	readonly repo: string;
	// What is known now: first from the search, from the saved models or from the recommended ones, then from Hugging Face.
	offer = $state.raw<Offer>()!;
	catalog = $state.raw<Catalog | null>(null);
	loading = $state(false);
	problem = $state.raw<unknown>(null);
	// The version that the card had is not in the repository any more, so another one was chosen for the user.
	replaced = $state(false);
	// The names of the chosen files. Empty: the recommended one.
	#version = $state('');
	#files = $state<Record<PartKind, string>>({ vision: '', mtp: '' });
	// The part that reads images comes with the model until the user turns it off. The faster writing does not help on every computer.
	#uses = $state<Record<PartKind, boolean>>({ vision: true, mtp: false });
	readonly #computer: () => Computer;
	#asking: Promise<Catalog> | undefined;

	// From the smallest to the largest, so the quality goes up along the table. Hugging Face gives them by name.
	readonly versions: VersionView[] = $derived.by(() => {
		const vision = this.uses('vision') ? this.part('vision')?.size_bytes : 0;
		const files = [...this.offer.files].sort((a, b) => a.size_bytes - b.size_bytes);
		return files.map((file) => ({ ...file, ...judged(this.offer, file, this.#computer(), vision), best: file.name === this.offer.best }));
	});
	readonly version: VersionView | undefined = $derived(this.versions.find((file) => file.name === this.#version) ?? this.versions.find((file) => file.best) ?? this.versions[0]);
	// Everything that downloads.
	readonly bytes: number = $derived((this.version?.size_bytes ?? 0) + this.parts.reduce((sum, file) => sum + file.size_bytes, 0));

	constructor(offer: Offer, computer: () => Computer, saved: SavedModel | null = null) {
		this.repo = offer.repo;
		this.offer = offer;
		this.#computer = computer;
		if (!saved) return;
		this.#version = saved.files[0]?.name ?? '';
		this.#files = { vision: saved.withVision, mtp: saved.withMtp };
		this.#uses = { vision: Boolean(saved.withVision) || saved.vision.length === 0, mtp: Boolean(saved.withMtp) };
	}

	// It has to be approved on Hugging Face first.
	get closed(): boolean {
		return this.catalog?.access === 'account' || this.catalog?.access === 'terms';
	}

	// The files of a kind that are known, the chosen one of them, and whether it comes with the model.
	uses(kind: PartKind): boolean {
		return this.offer[kind].length > 0 && this.#uses[kind];
	}

	part(kind: PartKind): OfferFile | undefined {
		return this.offer[kind].find((file) => file.name === this.#files[kind]) ?? preferred(this.offer[kind]);
	}

	get parts(): OfferFile[] {
		return (['vision', 'mtp'] as const).filter((kind) => this.uses(kind)).map((kind) => this.part(kind)!);
	}

	choose(version: string): void {
		this.#version = version;
		this.replaced = false;
	}

	use(kind: PartKind, value: boolean): void {
		this.#uses[kind] = value;
	}

	chooseFile(kind: PartKind, name: string): void {
		this.#files[kind] = name;
	}

	// The list of files, asked once. A failure is told in the card, and the next call asks again.
	async load(): Promise<Catalog | undefined> {
		if (this.catalog) return this.catalog;
		this.loading = true;
		this.problem = null;
		try {
			const catalog = await (this.#asking ??= api.getCatalog(this.repo));
			this.take(catalog);
			return catalog;
		} catch (reason) {
			this.problem = reason;
			return undefined;
		} finally {
			this.#asking = undefined;
			this.loading = false;
		}
	}

	take(catalog: Catalog): void {
		const old = this.offer;
		const offer = offerOfCatalog(catalog, this.#computer());
		const has = (files: readonly OfferFile[], name: string | undefined) => files.some((file) => file.name === name);
		// What the user chose or saved stays chosen, and so do the files that the card showed beside it.
		const chosen = this.#version;
		for (const kind of ['vision', 'mtp'] as const) if (has(old[kind], this.part(kind)?.name)) this.#files[kind] = this.part(kind)!.name;
		// Hugging Face does not count the lookup tables by themselves.
		this.offer = { ...offer, name: old.name, ple: offer.ple || old.ple, best: has(offer.files, old.best) ? old.best : offer.best };
		this.catalog = catalog;
		if (chosen && !has(offer.files, chosen)) {
			this.#version = '';
			this.replaced = true;
		}
	}

	// The files to download, by their addresses.
	addresses(): { url: string; extra: string[] } | undefined {
		const catalog = this.catalog;
		const file = catalog?.files.find((item) => item.name === this.version?.name);
		if (!catalog || !file) return undefined;
		const beside = [...catalog.projectors, ...(catalog.mtp_files ?? [])];
		return { url: file.url, extra: this.parts.map((part) => beside.find((item) => item.name === part.name)?.url).filter((url) => url !== undefined) };
	}

	// What stays on this computer when the model is saved for later.
	saved(at: number): SavedModel {
		const { version, offer } = this;
		const file = offer.files.find((item) => item.name === version?.name);
		return { ...offer, files: file ? [file] : [], at, withVision: this.uses('vision') ? this.part('vision')!.name : '', withMtp: this.uses('mtp') ? this.part('mtp')!.name : '' };
	}
}

// Hugging Face does not know the repository, or its name is not one.
export const unknownRepo = (reason: unknown): boolean => reason instanceof ApiError && (reason.status === 400 || reason.status === 404);

// The lists of files come for the cards that are in sight or close to it, a few at a time, in the order in which they came.
export class CardQueue {
	readonly #waiting: OfferCard[] = [];
	readonly #most: number;
	#running = 0;

	constructor(most = 3) {
		this.#most = most;
	}

	add(card: OfferCard): () => void {
		if (!card.catalog && !card.loading && !card.problem) {
			this.#waiting.push(card);
			this.#next();
		}
		// A card that went away before its turn is not asked for.
		return () => {
			const index = this.#waiting.indexOf(card);
			if (index >= 0) this.#waiting.splice(index, 1);
		};
	}

	#next(): void {
		while (this.#running < this.#most) {
			const card = this.#waiting.shift();
			if (!card) return;
			this.#running++;
			void card.load().finally(() => {
				this.#running--;
				this.#next();
			});
		}
	}
}
