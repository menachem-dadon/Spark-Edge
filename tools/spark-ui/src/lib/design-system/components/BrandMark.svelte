<script lang="ts">
	interface Props {
		// Width and height in pixels or as a CSS length.
		size: number | string;
		// "mono" is the quiet mark in one color, for a screen with nothing to use.
		tone?: 'color' | 'mono';
		// "ambient" floats slowly. "boot" unfolds once and stays still.
		motion?: 'none' | 'ambient' | 'boot';
	}

	let { size, tone = 'color', motion = 'none' }: Props = $props();
	const dimension = $derived(typeof size === 'number' ? `${size}px` : size);
</script>

<span class={['brand-mark', tone === 'mono' ? 'mono' : motion]} style:width={dimension} style:height={dimension} aria-hidden="true"></span>

<style>
	/* The nearest theme gives the images, so a frame with its own theme gets the right ones. Only the image in use is loaded. */
	:global([data-theme="dark"]) { --mark: url('$brand/svg/spark-edge-glyph.svg'); --mark-ambient: url('$brand/svg/spark-edge-ambient-glyph.svg'); --mark-boot: url('$brand/svg/spark-edge-boot-glyph.svg'); --mark-mono: url('$brand/svg/spark-edge-mono-light.svg'); }
	:global([data-theme="light"]) { --mark: url('$brand/svg/spark-edge-glyph-light-surface.svg'); --mark-ambient: url('$brand/svg/spark-edge-ambient-glyph-light-surface.svg'); --mark-boot: url('$brand/svg/spark-edge-boot-glyph-light-surface.svg'); --mark-mono: url('$brand/svg/spark-edge-mono-dark.svg'); }
	.brand-mark { display: inline-block; flex: none; vertical-align: middle; background: var(--mark) center / contain no-repeat; }
	.ambient { background-image: var(--mark-ambient); }
	.boot { background-image: var(--mark-boot); }
	.mono { background-image: var(--mark-mono); }
	/* The page cannot stop an animation inside an image, so less motion takes the still image. */
	:global(.reduce-motion) .ambient, :global(.reduce-motion) .boot { background-image: var(--mark); }
	@media (prefers-reduced-motion: reduce) {
		.ambient, .boot { background-image: var(--mark); }
	}
</style>
