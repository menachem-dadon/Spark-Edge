// Where the last press was. A window that a press opened grows out of that place and goes back to it. A window that a key or the
// program opened has no such place.
import { foundations } from './tokens';

interface Press {
	x: number;
	y: number;
	at: number;
}
let press: Press | null = null;

// A window may first ask the server something.
const RECENT_MS = 1500;

export function watchPresses(): () => void {
	const stop = new AbortController();
	const options = { capture: true, signal: stop.signal };
	addEventListener(
		'click',
		(event) => {
			let { clientX: x, clientY: y } = event;
			// Enter and Space press the middle of a button.
			if (!event.detail && event.target instanceof Element) {
				const box = event.target.getBoundingClientRect();
				x = box.left + box.width / 2;
				y = box.top + box.height / 2;
			}
			press = { x, y, at: performance.now() };
		},
		options
	);
	addEventListener('keydown', () => (press = null), options);
	return () => stop.abort();
}

// For a window in the middle of the area under the title bar, as a transform-origin.
export function windowOrigin(): string {
	if (!press || performance.now() - press.at > RECENT_MS) return '50% 50%';
	const x = press.x - innerWidth / 2;
	const y = press.y - (innerHeight + parseInt(foundations.titleH, 10)) / 2;
	return `calc(50% + ${x.toFixed(0)}px) calc(50% + ${y.toFixed(0)}px)`;
}
