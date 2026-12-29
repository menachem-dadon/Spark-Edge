<script lang="ts">
	import { untrack } from 'svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import { reducedMotion, settleTime, springCurve, springs } from '$lib/design-system/motion';
	import { useI18n } from '$lib/state/ui-scope';

	// The button of a thinking. While the model thinks it says what the model thinks about now and for how long. It only grows then,
	// so its end does not run back and forth, and when the thinking ends it takes the size of its words.
	interface Props {
		words: string;
		time: string;
		// The thinking is written now.
		live: boolean;
		open: boolean;
		label: string;
		controls: string;
		onToggle: () => void;
	}

	let { words, time, live, open, label, controls, onToggle }: Props = $props();
	const i18n = useI18n();
	const LIGHT_MS = 900;
	const LIGHT_WIDTH = 140;
	const END_GAP = 10;
	let button = $state<HTMLButtonElement | null>(null);
	let skin = $state<HTMLElement | null>(null);
	let light = $state<HTMLElement | null>(null);
	let box = $state<HTMLElement | null>(null);
	let tail = $state<HTMLElement | null>(null);
	// What moves now, and what the change that comes starts from.
	let going: Animation[] = [];
	let ghost: HTMLElement | undefined;
	let before: { wide: number; words: string; step: HTMLElement } | undefined;
	let widest = 0;

	// The layout changes once for each line. Then the shade, the words and the end of the capsule go to their places by themselves,
	// from where they are on the screen, also in the middle of another motion.
	$effect.pre(() => {
		void [words, live, open];
		untrack(() => {
			const step = box?.firstElementChild as HTMLElement | null | undefined;
			if (!button || !tail || !step) return;
			const [whole, end] = [button.getBoundingClientRect(), tail.getBoundingClientRect()];
			const wide = (i18n.dir === 'rtl' ? whole.right - end.left : end.right - whole.left) + END_GAP;
			before = { wide, words: step.textContent, step: step.cloneNode(true) as HTMLElement };
			before.step.style.width = `${step.offsetWidth}px`;
		});
	});
	$effect(() => {
		void [words, live, open];
		untrack(change);
	});

	function move(node: HTMLElement, frames: Keyframe[], spring = springs.smooth): Animation {
		const animation = node.animate(frames, { duration: settleTime(spring) * 1000, easing: springCurve(spring) });
		going.push(animation);
		return animation;
	}

	function change() {
		if (!button || !skin || !box || !tail) return;
		const from = before;
		before = undefined;
		for (const animation of going.splice(0)) animation.cancel();
		ghost?.remove();
		skin.style.insetInlineEnd = button.style.minWidth = '';
		if (live && !open) {
			widest = Math.max(widest, button.offsetWidth);
			// A window that gets narrow makes it shorter.
			button.style.minWidth = `min(${widest}px, 100%)`;
		}
		if (!from || reducedMotion()) return;
		const [now, width, left] = [words, button.offsetWidth, i18n.dir === 'rtl'];
		const gap = from.wide - width;
		if (Math.abs(gap) > 0.5) {
			const cut = (value: number, round = '') => `inset(0 ${left ? 0 : value}px 0 ${left ? value : 0}px${round})`;
			const round = ' round 17px';
			if (gap < 0) move(skin, [{ clipPath: cut(-gap, round) }, { clipPath: cut(0, round) }]);
			else {
				const shade = skin;
				shade.style.insetInlineEnd = `${-gap}px`;
				move(shade, [{ clipPath: cut(0, round) }, { clipPath: cut(gap, round) }]).onfinish = () => (shade.style.insetInlineEnd = '');
			}
			move(box, [{ clipPath: cut(-gap) }, { clipPath: cut(0) }]);
			move(tail, [{ transform: `translateX(${left ? -gap : gap}px)` }, { transform: 'none' }]);
		}
		if (from.words === now) return;
		const old = (ghost = from.step);
		old.classList.add('old');
		box.append(old);
		move(old, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-100%)' }]).onfinish = () => old.remove();
		move(box.firstElementChild as HTMLElement, [{ opacity: 0, transform: 'translateY(100%)' }, { opacity: 1, transform: 'none' }]);
		if (!light || !live || open) return;
		const [start, end] = left ? [LIGHT_WIDTH, -width] : [-LIGHT_WIDTH, width];
		going.push(light.animate([{ transform: `translateX(${start}px)`, opacity: 1 }, { transform: `translateX(${end}px)`, opacity: 1 }], { duration: LIGHT_MS, easing: 'cubic-bezier(.4, 0, .3, 1)' }));
	}
</script>

<button class={['think', live && 'live']} aria-label={label} aria-expanded={open} aria-controls={controls} onclick={onToggle} bind:this={button}>
	<span class="skin" bind:this={skin}>{#if live}<span class="light" bind:this={light}></span>{/if}</span>
	<Icon name="brain" class="brain" />
	<span class="words" bind:this={box}><span class="step" dir="auto">{words}</span></span>
	<span class="tail" bind:this={tail}>{#if time}<span class="time">{time}</span>{/if}<Icon name="down" class="chev" /></span>
</button>

<style>
	.think { position: relative; isolation: isolate; display: inline-flex; align-items: center; gap: 8px; max-width: min(100%, 560px); height: var(--h-m); padding-inline: 12px 10px; border-radius: 999px; --corner: round; font-size: 14px; line-height: var(--h-m); text-align: start; vertical-align: top; color: var(--text-2); }
	.think.live, .think:hover { color: var(--text); }
	.think :global(svg.i) { width: 16px; height: 16px; }
	.think :global(.brain) { flex: none; transition: color 240ms linear; }
	.think.live :global(.brain) { color: var(--accent); }
	.think :global(.chev) { transition: rotate var(--m-fast) var(--ease); }
	.think[aria-expanded="true"] :global(.chev) { rotate: 180deg; }
	.skin { position: absolute; z-index: -1; inset: 0; border-radius: inherit; --corner: inherit; overflow: hidden; background: var(--fill); transition: background-color 240ms linear; }
	.think:hover .skin { background: var(--btn-hover); }
	.light { position: absolute; inset-block: 0; inset-inline-start: 0; width: 140px; opacity: 0; background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--accent) 16%, transparent), transparent); }
	.words { position: relative; flex: 1 1 auto; min-width: 0; height: 100%; overflow-x: visible; overflow-y: clip; }
	.step { display: block; width: fit-content; max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.words > :global(.old) { position: absolute; top: 0; inset-inline-start: 0; max-width: none; }
	.tail { flex: none; display: inline-flex; align-items: center; gap: 6px; color: var(--text-2); }
	.time { font-size: 13px; font-variant-numeric: tabular-nums; white-space: nowrap; }
	.live .time { min-width: 38px; text-align: end; }
	.think:not(.live) .tail { margin-inline-start: -4px; }
</style>
