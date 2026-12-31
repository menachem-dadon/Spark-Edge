// Our own tooltips. An element carries its words in data-tip, and one host for the whole window shows them (TipHost.svelte).

// Spread it on an element: {...tip(text)}. A screen reader hears the text too, after the name of the element. A tip that only
// repeats the name of the element says nothing new there: give the element data-tip alone.
export function tip(text: string | null | undefined): { 'data-tip'?: string; 'aria-description'?: string } {
	return text ? { 'data-tip': text, 'aria-description': text } : {};
}

// data-tip-name is for an element whose tip says something else, such as a time: where its name is cut, the tip starts with it.

// The sign that explains a setting ("?") shows its words sooner and longer than a tip: a press keeps them, and so does a pointer
// that rests on them.
export const isHelp = (node: HTMLElement): boolean => node.dataset.tipKind === 'help';

const clean = (text: string) => text.replace(/\s+/g, ' ').trim();

// A part of the text is cut at its end, so its words cannot all be read on the screen.
export function isCut(node: HTMLElement): boolean {
	const cuts = (part: Element) => part.scrollWidth > part.clientWidth + 1 || part.scrollHeight > part.clientHeight + 1;
	return [node, ...node.querySelectorAll('*')].slice(0, 40).some((part) => part instanceof HTMLElement && part.clientWidth > 1 && getComputedStyle(part).overflow !== 'visible' && cuts(part));
}

// What the eye reads in an element: an icon with a name for a screen reader only shows no words.
function seen(node: HTMLElement): string {
	return [...node.querySelectorAll<HTMLElement>('.sr-only')].reduce((text, hidden) => text.replace(hidden.innerText, ''), node.innerText);
}

// The element already shows these words, so a tip would only repeat them.
export function alreadyShown(node: HTMLElement, text: string): boolean {
	return clean(seen(node)).includes(clean(text)) && !isCut(node);
}
