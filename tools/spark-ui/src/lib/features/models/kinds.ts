// The categories of the models screen, in their order. A new kind of model gets a row here, and a model belongs to the first
// category that holds it.
import { goto } from '$app/navigation';
import type { LibraryModel } from '$lib/api/types';
import type { IconName } from '$lib/design-system/icons';
import type { MessageKey } from '$lib/i18n';
import { forChat, type LibraryFilter } from './model-info';

export type ModelKind = 'language' | 'embedding' | 'dictation';

export interface LibraryKind {
	id: ModelKind;
	label: MessageKey;
	icon: IconName;
	holds: (model: LibraryModel) => boolean;
	filters: readonly LibraryFilter[];
	// What an empty category says: what these models are for and how to get one.
	none: MessageKey;
	about: MessageKey;
	// What Discover looks for when the user wants one more model of this kind.
	find?: string;
}

// The models of a category without "holds" are not files of the library, so it has a panel of its own.
export type KindInfo = LibraryKind | (Pick<LibraryKind, 'id' | 'label' | 'icon'> & { holds?: undefined });

export const kinds: readonly KindInfo[] = [
	{ id: 'language', label: 'kind.language', icon: 'chat', holds: forChat, filters: ['all', 'favorites', 'loaded', 'vision', 'tools'], none: 'kind.languageNone', about: 'library.emptyBody' },
	{ id: 'embedding', label: 'kind.embedding', icon: 'search', holds: (model) => !model.draft_only && Boolean(model.purpose), filters: ['all', 'favorites', 'loaded'], none: 'kind.embeddingNone', about: 'kind.embeddingAbout', find: 'embedding' },
	{ id: 'dictation', label: 'kind.dictation', icon: 'mic' }
];

export const kindInfo = (id: ModelKind): KindInfo => kinds.find((kind) => kind.id === id) ?? kinds[0]!;

export const kindOf = (model: LibraryModel): ModelKind => kinds.find((kind) => kind.holds?.(model))?.id ?? 'language';

// The router leaves what follows the "?" to the screen: #/models?kind=embedding, #/discover?find=embedding.
export const inAddress = (hash: string, name: string): string => new URLSearchParams(hash.split('?')[1] ?? '').get(name) ?? '';

export const kindInAddress = (hash: string): ModelKind => kinds.find((kind) => kind.id === inAddress(hash, 'kind'))?.id ?? 'language';

// The language models keep the plain address of the screen.
export const kindHref = (id: ModelKind): string => (id === 'language' ? '#/models' : `#/models?kind=${id}`);

export const holdsFile = (model: LibraryModel, path: string): boolean => model.path === path || (model.files ?? []).includes(path);

// Opens the library in the category of this model, which scrolls to it and marks it for a moment.
export function showInLibrary(shell: { arrived: string }, model: LibraryModel): void {
	shell.arrived = model.id;
	void goto(kindHref(kindOf(model)));
}

export function findHref(id: ModelKind): string {
	const kind = kindInfo(id);
	return kind.holds && kind.find ? `#/discover?find=${kind.find}` : '#/discover';
}
