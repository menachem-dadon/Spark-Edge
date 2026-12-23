import { foundations } from './tokens';

// The window frame (wave UI-8.2): sheets, dialogs and menus stay below the title bar and never cover the window buttons.

// A click on the title bar (a window button, a drag) or on a toast leaves an open sheet or dialog as it is.
export function keepOnTitlebar(event: Event): void {
	if (event.target instanceof Element && event.target.closest('.titlebar, .toast')) event.preventDefault();
}

// The room a menu keeps from the edges of the window. On top it also keeps clear of the title bar.
export const floatingPadding = { top: parseInt(foundations.titleH, 10) + 8, bottom: 8, left: 8, right: 8 };
