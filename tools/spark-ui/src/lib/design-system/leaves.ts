// What opens over the page leaves by itself (base.css, data-fades), but sometimes its whole screen goes away in the middle of
// that, for example after "Delete project" or an action of a menu that opens another screen. Then its last picture comes back to
// the page for the rest of its way. It answers nothing: the program has already let go of it.
import type { Attachment } from 'svelte/attachments';
import { FADE_MS, OUT_MS, reducedMotion, springCurve, springs } from './motion';

// A normal way out ends a little before or after its time.
const DONE = 0.85;

// `home`: where the part stood, the layer of the menus and windows.
export function leaves(home: () => Element | null | undefined): Attachment<HTMLElement> {
	return (node) => {
		if (!node.animate) return;
		let closed = 0;
		const watch = new MutationObserver(() => (closed = node.dataset.state === 'closed' ? performance.now() : 0));
		watch.observe(node, { attributes: true, attributeFilter: ['data-state'] });
		return () => {
			watch.disconnect();
			const less = reducedMotion();
			const whole = less ? FADE_MS : OUT_MS;
			const done = closed ? (performance.now() - closed) / whole : 0;
			let root: HTMLElement = node;
			while (root.parentElement && root.parentElement !== document.body) root = root.parentElement;
			// Still in the page: only the owner of this changed, and nothing leaves.
			if (done > DONE || document.contains(root)) return;
			root.inert = true;
			root.setAttribute('aria-hidden', 'true');
			(home() ?? document.body).append(root);
			const time = { duration: whole * (1 - done), easing: less ? 'linear' : springCurve(springs.snappy) };
			for (const part of [root, ...root.querySelectorAll<HTMLElement>('[data-fades]')]) {
				if (!part.dataset.fades) continue;
				const moves = !less && part.dataset.fades !== 'cover';
				part.style.transition = 'none';
				part.style.opacity = '0';
				part.animate({ opacity: [1 - done, 0], ...(moves ? { scale: [String(1 - 0.06 * done), '0.94'] } : {}) }, time);
			}
			setTimeout(() => root.remove(), time.duration);
		};
	};
}
