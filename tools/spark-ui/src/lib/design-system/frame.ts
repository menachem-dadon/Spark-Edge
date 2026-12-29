import { FADE_MS, reducedMotion } from './motion';
import { foundations } from './tokens';

// The window frame (wave UI-8.2): dialogs and menus stay below the title bar and never cover the window buttons.

// A click on the title bar (a window button, a drag) or on a toast leaves an open dialog as it is.
export function keepOnTitlebar(event: Event): void {
	if (event.target instanceof Element && event.target.closest('.titlebar, .toast')) event.preventDefault();
}

// The first field in the body gets the focus, as the user opened the form to fill it, with its text selected for a new one to
// replace it. With no field, the first button that is not in the head does.
const FIRST_FIELD = 'input:not([type=checkbox]):not([type=radio]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])';
export function focusFirstField(event: Event, body: HTMLElement | null): void {
	const field = body?.querySelector<HTMLElement>(FIRST_FIELD);
	if (!field) return;
	event.preventDefault();
	field.focus();
	if (field instanceof HTMLInputElement) field.select();
}

// A press beside a form that has something typed in it shakes the form a little and leaves it open. With less motion it only dims.
export function shake(node: HTMLElement | null): void {
	if (reducedMotion()) node?.animate([{ opacity: 0.6 }, { opacity: 1 }], { duration: FADE_MS });
	else node?.animate([{ transform: 'none' }, { transform: 'scale(1.012)' }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
}

// While a menu is open, a press beside it only closes it, and the page does not scroll (base.css). The page works again as soon as
// the menu closes. The lock of the menu parts would stay until the menu is out of the page, so it is off (Menu.svelte).
let menus = 0;
export function holdPage(): () => void {
	menus += 1;
	document.documentElement.toggleAttribute('data-menu-open', true);
	return () => {
		menus -= 1;
		document.documentElement.toggleAttribute('data-menu-open', menus > 0);
	};
}

// A window, a menu or a list is open over the page. One that closes still shows for a moment, and does not count.
export function layerOpen(kinds: string): boolean {
	return [...document.querySelectorAll(kinds)].some((node) => !node.closest('[data-state="closed"], [inert], .keep.away'));
}

// The room a menu keeps from the edges of the window. On top it also keeps clear of the title bar.
export const floatingPadding = { top: parseInt(foundations.titleH, 10) + 8, bottom: 8, left: 8, right: 8 };
