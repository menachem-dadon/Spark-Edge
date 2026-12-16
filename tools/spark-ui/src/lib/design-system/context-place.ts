// What a right click hits (wave UI-8.2). The app menu (AppContextMenu.svelte) and the menus of rows and messages
// (ContextMenu.svelte) read it, so each click gets one menu: the menu of a text field, of the selected text, of a link,
// of a row or message, or none.

// Input types that hold text the user types, so cut, copy and paste make sense.
const TEXT_TYPES = new Set(['text', 'search', 'url', 'email', 'tel', 'password', 'number']);

export type TextField = HTMLInputElement | HTMLTextAreaElement;

export function textFieldOf(target: EventTarget | null): TextField | null {
	if (target instanceof HTMLTextAreaElement) return target;
	if (target instanceof HTMLInputElement && TEXT_TYPES.has(target.type)) return target;
	return null;
}

// The selected text, when the click is on it (or on an element that holds part of it). Empty otherwise.
export function selectedTextAt(target: EventTarget | null): string {
	const selection = typeof getSelection === 'function' ? getSelection() : null;
	if (!selection || selection.isCollapsed || !(target instanceof Node)) return '';
	const text = selection.toString();
	return text.trim() && selection.containsNode(target, true) ? text : '';
}

export function linkOf(target: EventTarget | null): HTMLAnchorElement | null {
	return target instanceof Element ? target.closest<HTMLAnchorElement>('a[href]') : null;
}

// A right click that the general menu answers before the menu of a row or a message: in a text field, or on selected text.
export function generalFirst(event: MouseEvent): boolean {
	return textFieldOf(event.target) !== null || selectedTextAt(event.target) !== '';
}
