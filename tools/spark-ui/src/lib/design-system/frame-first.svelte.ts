// A screen that takes long to build shows its frame first, and its body follows in the next picture. A screen that builds fast shows
// all of itself in one picture, so nothing flashes. The shell says which one comes, before the screen starts.
import { onMount } from 'svelte';

// A window that shows no pictures brings the body after this time.
export const BODY_LATEST_MS = 100;

let split = false;

export function frameFirst(on: boolean): void {
	split = on;
}

// Call while the frame starts. here says whether the body is in the page.
export function bodyFollows(): { readonly here: boolean } {
	let here = $state(!split);
	onMount(() => {
		if (here) return;
		const show = () => void (here = true);
		const latest = setTimeout(show, BODY_LATEST_MS);
		let after: ReturnType<typeof setTimeout>;
		// The task after the callback runs when the picture with the frame is out.
		const picture = requestAnimationFrame(() => (after = setTimeout(show)));
		return () => {
			clearTimeout(latest);
			clearTimeout(after);
			cancelAnimationFrame(picture);
		};
	});
	return {
		get here() {
			return here;
		}
	};
}
