// What a window is about, also while it closes: the last value that was there. Without it the window would be empty, or gone, in
// the middle of its way out.
export function lasting<T>(read: () => T | null | undefined): { readonly value: T | undefined } {
	let last: T | undefined;
	const kept = $derived.by(() => (last = read() ?? last));
	return {
		get value() {
			return kept;
		}
	};
}
