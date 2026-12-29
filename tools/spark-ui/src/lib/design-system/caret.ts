// A text field that has the focus always has its text cursor.
//
// After every change of the address SvelteKit clears the selection of the page, a moment after the new screen gave the focus to a
// field. That takes the cursor out of the field, and in the window of Windows such a field takes no letters, although it looks
// active. So the cursor goes back to where it was.

type TextField = HTMLInputElement | HTMLTextAreaElement;
const TYPED = 'textarea, input:not([type]), input:is([type="text"], [type="search"], [type="url"], [type="tel"], [type="password"], [type="number"], [type="email"])';

function activeField(): TextField | null {
	const active = document.activeElement;
	return active?.matches(TYPED) ? (active as TextField) : null;
}

export function keepCaret(): () => void {
	const controller = new AbortController();
	const { signal } = controller;
	// Without a cursor a field says that it is at its start, so the last place is kept here.
	let last: { field: TextField; from: number; to: number } | undefined;

	const check = () => {
		const field = activeField();
		if (!field) return;
		const from = field.selectionStart;
		const to = field.selectionEnd;
		// A field of a number does not tell the place.
		if (from === null || to === null) {
			if (!getSelection()?.rangeCount) field.select();
			return;
		}
		if (getSelection()?.rangeCount) {
			last = { field, from, to };
			return;
		}
		const end = field.value.length;
		const place = last?.field === field ? last : { from: end, to: end };
		field.setSelectionRange(Math.min(place.from, end), Math.min(place.to, end));
	};
	document.addEventListener('selectionchange', check, { signal });
	// The browser tells of a new selection later, and by then it can already be gone. A microtask still comes before that.
	document.addEventListener('focusin', () => queueMicrotask(check), { signal });
	return () => controller.abort();
}
