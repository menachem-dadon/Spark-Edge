// The way between the library and the page of a model: which model it leads to, and the parts of it that go along (carry.ts).
import type { NavigationTarget } from '@sveltejs/kit';
import type { Parts } from '$lib/design-system/carry';

export const modelOfRoute = (target: NavigationTarget | null | undefined): string | undefined => (target?.route.id === '/models/[[id]]' ? target.params?.id || undefined : undefined);

const partsIn = (box: Element | null | undefined, name: string): Parts => ({ mark: box?.querySelector<HTMLElement>('.vendor-mark'), name: box?.querySelector<HTMLElement>(name) });

export const partsOfRow = (id: string): Parts => partsIn(document.querySelector(`#models-panel [data-model="${CSS.escape(id)}"]`), '[data-model-name] bdi');

export const partsOfHead = (head: HTMLElement | null): Parts => partsIn(head, 'h1 bdi');
