<script lang="ts" module>
	// Which ones are open, until the window closes.
	const opened = new Set<string>();
</script>

<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import { FADE_MS } from '../motion';
	import { scrollerOf } from '../rows.svelte';
	import Icon from './Icon.svelte';

	// The last part of a page, which folds. It opens down, where nothing stands, so what the user reads never moves. When it closes,
	// its line stays where it was pressed, and the page keeps its length until the user scrolls up. What was inside stays as it was,
	// with the changes that were not saved yet.
	interface Props {
		id: string;
		title: string;
		// What is inside, in a few words.
		note?: string;
		// Something inside is not as usual, so a closed part does not hide it.
		mark?: string;
		// Stands at the end of the line of the title. The line stays in sight over the open part.
		aside?: Snippet;
		children: Snippet;
	}

	let { id, title, note, mark, aside, children }: Props = $props();
	const uid = $props.id();
	let open = $state(untrack(() => opened.has(id)));
	// Built with the first press, and it stays.
	let built = $state(untrack(() => open));
	let root = $state<HTMLElement | null>(null);
	let line = $state<HTMLElement | null>(null);
	let body = $state<HTMLElement | null>(null);
	// The length that the page keeps after the part closed.
	let tail = $state(0);
	let shrinking: AbortController | undefined;

	function toggle() {
		shrinking?.abort();
		if (open) void keepPlace();
		tail = 0;
		open = !open;
		built = true;
		if (open) opened.add(id);
		else opened.delete(id);
	}

	// It runs in the moment of the press, before the browser draws anything.
	async function keepPlace() {
		if (!root || !line) return;
		const scroller = scrollerOf(root);
		// While the part is open its line can stand at the edge of the window, far from its own place. The page goes to that place.
		const top = scroller.scrollTop - (line.getBoundingClientRect().top - root.getBoundingClientRect().top);
		const { signal } = (shrinking = new AbortController());
		// How much of the page is missing under the window without the tail.
		const missing = (at: number) => Math.max(0, Math.ceil(at + scroller.clientHeight - (scroller.scrollHeight - tail)));
		await tick();
		tail = missing(top);
		await tick();
		if (signal.aborted) return;
		scroller.scrollTop = top;
		scroller.addEventListener('scroll', () => {
			tail = Math.min(tail, missing(scroller.scrollTop));
			if (!tail) shrinking?.abort();
		}, { passive: true, signal });
	}

	$effect(() => {
		if (!open || !body) return;
		body.animate([{ opacity: 0 }, { opacity: 1 }], FADE_MS);
	});
	$effect(() => () => shrinking?.abort());
</script>

<div class={['folded', open && 'open']} data-folded={id} bind:this={root}>
	<div class="line" bind:this={line}>
		<h3><button type="button" aria-expanded={open} aria-controls="{uid}-body" onclick={toggle}>
			<Icon name="down" /><span class="name">{title}</span>{#if note}<span class="note">{note}</span>{/if}{#if mark}<span class="pill pill-info">{mark}</span>{/if}
		</button></h3>
		{#if aside}<div class="aside">{@render aside()}</div>{/if}
	</div>
	<div id="{uid}-body" hidden={!open} bind:this={body}>{#if built}{@render children()}{/if}</div>
	{#if tail}<div style:height="{tail}px"></div>{/if}
</div>

<style>
	.folded { margin-top: 24px; }
	.line { display: flex; align-items: center; gap: 16px; }
	.open > .line { position: sticky; top: 0; z-index: 2; background: var(--layer); }
	h3 { flex: 1; min-width: 0; margin: 0; }
	h3 button { width: 100%; display: flex; align-items: center; gap: 10px; min-height: 48px; padding-inline: 12px; border-radius: var(--r-s); font: inherit; font-size: 14px; text-align: start; transition: background var(--m-fast); }
	h3 button:hover { background: var(--fill-hover); }
	h3 button > :global(svg.i) { flex: none; width: 16px; height: 16px; color: var(--text-2); rotate: 90deg; transition: rotate var(--m-fast); }
	:global([dir='ltr']) h3 button > :global(svg.i) { rotate: -90deg; }
	.open h3 button > :global(svg.i) { rotate: 0deg; }
	.name { flex: none; font-weight: 600; }
	.note { min-width: 0; font-weight: 400; font-size: 13px; color: var(--text-2); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.pill { flex: none; }
</style>
