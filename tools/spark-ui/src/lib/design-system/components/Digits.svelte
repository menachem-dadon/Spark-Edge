<script lang="ts">
	import { untrack } from 'svelte';
	import { reducedMotion, settleTime, springCurve, springs } from '../motion';

	// A number, without its unit, that changes while the user looks at it: only the digits that changed roll to the new ones. The text is a plain number
	// for a screen reader, a copy and a search.
	interface Props {
		text: string;
		// The number changes at once, for example while the model writes on this computer.
		still?: boolean;
	}

	let { text, still = false }: Props = $props();
	let row = $state<HTMLElement | null>(null);
	let was = '';
	const isDigit = (char: string | undefined): char is string => char !== undefined && char >= '0' && char <= '9';
	const numberIn = (value: string) => Number(value.replace(/\D/g, ''));

	$effect(() => {
		const now = text;
		untrack(() => {
			const before = was;
			was = now;
			if (row && before && before !== now && !still && !document.hidden && !reducedMotion()) roll(row, before, now);
		});
	});

	// The digits are compared from the end, so 9 that becomes 10 changes its ones first.
	function roll(row: HTMLElement, before: string, now: string) {
		const from = numberIn(now) > numberIn(before) ? 1 : -1;
		for (let place = 1; place <= now.length; place++) {
			const old = before.at(-place);
			const char = now.at(-place);
			const node = row.children[now.length - place];
			if (!(node instanceof HTMLElement) || !isDigit(char) || !isDigit(old) || old === char) continue;
			node.dataset.was = old;
			node.dataset.from = from > 0 ? 'below' : 'above';
			const animation = node.animate([{ translate: `0 ${from * 100}%` }, { translate: '0 0' }], { duration: settleTime(springs.snappy) * 1000, easing: springCurve(springs.snappy) });
			animation.onfinish = () => {
				delete node.dataset.was;
			};
		}
	}
</script>

<span class="digits" bind:this={row}>{#each text as char, index (text.length - index)}<span>{char}</span>{/each}</span>

<style>
	/* The clip does not change the line, as "overflow" can. */
	.digits { display: inline-block; direction: ltr; clip-path: inset(0 -2px); font-variant-numeric: tabular-nums; white-space: pre; }
	.digits > span { display: inline-block; position: relative; }
	.digits > :global(span[data-was])::before { content: attr(data-was); position: absolute; inset-inline-start: 0; top: -100%; }
	.digits > :global(span[data-from='above'][data-was])::before { top: 100%; }
</style>
