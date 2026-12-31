// Where the focus goes in the chat (8.3.7). The message box takes it back after most actions, but never from a reader
// who selects text, types in another field or works in a dialog.

import { layerOpen } from '$lib/design-system/frame';

const FIELD = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
// The fields that hold text. A slider or a switch is not one: the reader is done with it after one press.
const TEXT_FIELD = 'select, textarea, input:not([type="range"], [type="checkbox"], [type="radio"], [type="button"], [type="file"]), [contenteditable=""], [contenteditable="true"]';
// A menu or a panel that closes is not a place the reader works in.
const CLOSING = '[data-menu-content], [data-popover-content]';
const OPEN_MENU = '[data-menu-content][data-state="open"], [data-popover-content][data-state="open"]';
// The code and the diagrams of an answer have buttons and long parts that a keyboard moves through.
const ANSWER_BLOCKS = '.msg-ai .codeblock, .msg-ai .mermaid-block';

export function composerField(): HTMLTextAreaElement | null {
	return document.querySelector<HTMLTextAreaElement>('textarea[data-composer]');
}

// A dialog, an alert or a small form (FormPopover) is open: it holds the focus.
export function dialogOpen(): boolean {
	return layerOpen('[role="dialog"][aria-modal="true"], [data-form-popover], [role="alertdialog"], dialog[open]');
}

// Text is selected outside the message box, for example to copy it from an answer.
export function selecting(): boolean {
	const selection = getSelection();
	if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
	const field = composerField();
	return !field || !field.parentElement?.contains(selection.anchorNode ?? null);
}

// The focus is in another text field (the search of the list, a new name, a setting of the conversation). A part that
// closes (leaving) does not hold it.
export function inOtherField(leaving?: Element | null): boolean {
	const active = document.activeElement;
	if (!active || active === composerField() || active.closest(CLOSING) || leaving?.contains(active)) return false;
	return active.matches(TEXT_FIELD);
}

// Moves the focus to the message box when nothing above holds it. True when the box has the focus.
export function focusComposer(leaving?: Element | null): boolean {
	const field = composerField();
	if (!field || field.disabled) return false;
	if (document.activeElement === field) return true;
	// The buttons of the box work also beside the settings that lie over the conversation.
	const beside = document.activeElement?.closest('[data-composer-row]') != null;
	if (inOtherField(leaving) || (dialogOpen() && !beside) || selecting()) return false;
	field.focus({ preventScroll: true });
	return document.activeElement === field;
}

// Something holds the focus only for a moment: a button of the mouse is down (a slider in the hand), text is selected, the
// reader works inside a page that the model wrote, or moves with the keyboard through the code of an answer.
function heldForNow(): boolean {
	const active = document.activeElement;
	return document.querySelector(':active') !== null || selecting() || active instanceof HTMLIFrameElement || (active?.matches(':focus-visible') === true && active.closest(ANSWER_BLOCKS) !== null);
}

// The end of an answer: the message box takes the focus. What holds it for now delays that until it ends, and another text
// field, a menu or a dialog keeps it. The result stops the wait.
export function returnFocus(): () => void {
	const controller = new AbortController();
	const { signal } = controller;
	const attempt = () => {
		if (signal.aborted) return;
		if (inOtherField() || dialogOpen() || document.querySelector(OPEN_MENU)) controller.abort();
		else if (!heldForNow()) {
			controller.abort();
			focusComposer();
		}
	};
	// After the press or the move that ends it did its own work.
	const later = () => setTimeout(attempt);
	document.addEventListener('selectionchange', later, { signal });
	document.addEventListener('pointerup', later, { signal, capture: true });
	document.addEventListener('focusin', later, { signal });
	attempt();
	return () => controller.abort();
}

// Text of the conversation was copied, so its selection did its work and the message box takes the focus.
export function copyDone(event: ClipboardEvent): void {
	if (event.target instanceof Element && event.target.closest(FIELD)) return;
	setTimeout(() => {
		if (!selecting() || inOtherField() || dialogOpen()) return;
		getSelection()?.removeAllRanges();
		focusComposer();
	});
}

// A press of the mouse on a button of the conversation (copy, fold, another version) did its work: the message box takes
// the focus, unless the button opened something or moved the focus itself. The keyboard stays on its button, and so does the
// search inside the conversation, whose keys (Enter, Esc) go on working after a press on its arrows.
export function pressDone(event: MouseEvent): void {
	if (event.detail === 0 || !(event.target instanceof Element)) return;
	const button = event.target.closest('button');
	if (!button || button.closest('[data-composer-row], [role="search"]')) return;
	setTimeout(() => {
		const active = document.activeElement;
		if (!document.querySelector(OPEN_MENU) && (active === button || active === document.body)) focusComposer();
	});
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

// Ctrl+V. The key code works with a Hebrew keyboard layout too.
function pastes(event: KeyboardEvent): boolean {
	return (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.code === 'KeyV';
}

// A key on the chat screen that goes to the message box (type-to-focus), a letter or a paste: the focus is not in a field, in
// a menu, in a list that finds rows by their first letter, or in a dialog.
export function typesToComposer(event: KeyboardEvent): boolean {
	if (!(writesCharacter(event) || pastes(event)) || event.defaultPrevented || dialogOpen()) return false;
	const target = event.target instanceof Element ? event.target : null;
	if (target && target !== document.body) {
		if (!target.closest('[data-chat]')) return false;
		if (target.closest(`${FIELD}, [role="menu"], [role="listbox"], [role="tree"], [role="grid"], [role="combobox"], [role="slider"], [role="radiogroup"], ${CLOSING}`)) return false;
	}
	const field = composerField();
	return field !== null && !field.disabled;
}
