// Where the focus goes in the chat (8.3.7). The message box takes it back after most actions, but never from a reader
// who selects text, types in another field or works in a dialog.

const FIELD = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
// A menu or a panel that closes is not a place the reader works in.
const CLOSING = '[data-menu-content], [data-popover-content]';

export function composerField(): HTMLTextAreaElement | null {
	return document.querySelector<HTMLTextAreaElement>('textarea[data-composer]');
}

// A modal dialog or an alert is open: it holds the focus.
export function dialogOpen(): boolean {
	return document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"], dialog[open]') !== null;
}

// Text is selected outside the message box, for example to copy it from an answer.
export function selecting(): boolean {
	const selection = getSelection();
	if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
	const field = composerField();
	return !field || !field.parentElement?.contains(selection.anchorNode ?? null);
}

// The focus is in another field (the search of the list, a new name, a setting of the conversation). A part that closes
// (leaving) does not hold it.
export function inOtherField(leaving?: Element | null): boolean {
	const active = document.activeElement;
	if (!active || active === composerField() || active.closest(CLOSING) || leaving?.contains(active)) return false;
	return active.matches(FIELD);
}

// Moves the focus to the message box when nothing above holds it. True when the box has the focus.
export function focusComposer(leaving?: Element | null): boolean {
	const field = composerField();
	if (!field || field.disabled) return false;
	if (document.activeElement === field) return true;
	if (inOtherField(leaving) || dialogOpen() || selecting()) return false;
	field.focus({ preventScroll: true });
	return document.activeElement === field;
}

// The bar of the search inside the conversation, when it is open.
export function focusFind(): boolean {
	const button = document.querySelector<HTMLElement>('[data-find-next]');
	button?.focus({ preventScroll: true });
	return button !== null && document.activeElement === button;
}

// The list closed, so the focus goes back to the button that opens it.
export function focusListToggle(): void {
	document.querySelector<HTMLElement>('.chat-head [data-toggle="list"]')?.focus();
}

// A menu or a panel of the chat closed: the focus goes to the message box, or stays where an action put it on purpose
// (a new name, a dialog). False gives it back to the button of the menu.
export function menuClosed(): boolean {
	return focusComposer() || inOtherField() || dialogOpen();
}

// A key that writes one character, with no shortcut key held. Space and Enter press the button that has the focus.
export function writesCharacter(event: KeyboardEvent): boolean {
	if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return false;
	return [...event.key].length === 1 && event.key !== ' ';
}

// A key on the chat screen that goes to the message box (type-to-focus): the focus is not in a field, in a menu, in a list
// that finds rows by their first letter, or in a dialog.
export function typesToComposer(event: KeyboardEvent): boolean {
	if (!writesCharacter(event) || event.defaultPrevented || dialogOpen()) return false;
	const target = event.target instanceof Element ? event.target : null;
	if (target && target !== document.body) {
		if (!target.closest('[data-chat]')) return false;
		if (target.closest(`${FIELD}, [role="menu"], [role="listbox"], [role="tree"], [role="grid"], [role="combobox"], [role="slider"], [role="radiogroup"], ${CLOSING}`)) return false;
	}
	const field = composerField();
	return field !== null && !field.disabled;
}
