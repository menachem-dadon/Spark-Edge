import { redirect } from '@sveltejs/kit';

// Until the main screens arrive (wave UI-2), the start page is the component gallery.
export function load(): never {
	// With the hash router, app paths live after the #.
	redirect(307, '#/gallery');
}
