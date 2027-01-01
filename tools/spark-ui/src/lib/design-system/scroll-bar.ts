// The room that a scroll bar takes beside what scrolls, as the CSS length --bar. A list that keeps this room (scrollbar-gutter)
// takes it off its own space at that side, so what is in it stays in line with what is over and under it. 0 where bars float.
function measure(): void {
	const area = document.createElement('div');
	const inside = area.appendChild(document.createElement('div'));
	area.style.cssText = 'position: absolute; visibility: hidden; width: 100px; height: 10px; overflow-y: auto; scrollbar-gutter: stable; scrollbar-width: thin;';
	document.documentElement.append(area);
	const bar = 100 - inside.getBoundingClientRect().width;
	area.remove();
	document.documentElement.style.setProperty('--bar', `${bar.toFixed(2)}px`);
}

// Measures it now, and again when the zoom or the screen changes. Returns a function that stops this.
export function watchBar(): () => void {
	let ratio = devicePixelRatio;
	const again = () => {
		if (devicePixelRatio === ratio) return;
		ratio = devicePixelRatio;
		measure();
	};
	measure();
	addEventListener('resize', again, { passive: true });
	return () => removeEventListener('resize', again);
}
