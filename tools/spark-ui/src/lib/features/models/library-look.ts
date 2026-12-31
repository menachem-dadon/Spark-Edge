// How the library was left. In this window it opens the same way again: the category, the search, the filter, the order, and the
// place in the list. A press on "Models" in the side bar brings it back too, as every screen opens where the user left it.
import type { ModelKind } from './kinds';
import type { LibraryFilter, LibrarySort } from './model-info';

interface LibraryLook {
	query: string;
	sort: LibrarySort;
	view: 'list' | 'grid';
	// These two belong to one category.
	kind: ModelKind;
	filter: LibraryFilter;
	top: number;
}

const fresh = (): LibraryLook => ({ query: '', sort: 'recent', view: 'list', kind: 'language', filter: 'all', top: 0 });

export const look: LibraryLook = fresh();

// For tests, where many windows share one module.
export const forgetLook = (): void => void Object.assign(look, fresh());
