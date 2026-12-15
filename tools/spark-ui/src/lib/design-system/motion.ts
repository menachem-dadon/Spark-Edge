// Less motion: the setting of Settings > Appearance (and power saving) or the choice of Windows. CSS stops the
// animations by itself (base.css); motion that code makes asks here first.
export function reducedMotion(): boolean {
	return document.documentElement.classList.contains('reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;
}
