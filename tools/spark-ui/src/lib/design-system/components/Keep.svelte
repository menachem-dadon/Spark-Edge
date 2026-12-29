<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import { setUiScope, useUiScope } from '$lib/state/ui-scope';
	import { stay } from '../stay';

	// A screen that stays while another one takes its place, so the way back to it builds nothing. Behind the other screen nothing of
	// it is laid out, painted, reached by the keyboard or read by a screen reader, and after a moment nothing in it runs.
	interface Props {
		shown: boolean;
		children: Snippet;
	}

	let { shown, children }: Props = $props();
	const outer = useUiScope();
	// What ends by itself has this long: a panel on its way, a menu that closes. A menu that is still there gets more time, as one
	// that sleeps would stay over the next screen.
	const REST_MS = 250;
	const LONGEST_MS = 3000;
	let asleep = $state(untrack(() => !shown));

	setUiScope({
		get locale() {
			return outer.locale;
		},
		get dir() {
			return outer.dir;
		},
		get theme() {
			return outer.theme;
		},
		get level() {
			return outer.level;
		},
		get portal() {
			return outer.portal;
		},
		get away() {
			return !shown || Boolean(outer.away);
		},
		get asleep() {
			return asleep || Boolean(outer.asleep);
		}
	});

	$effect(() => {
		const rests = !shown;
		const { portal } = untrack(() => outer);
		const start = performance.now();
		let timer = 0;
		const rest = () => {
			const leaves = rests && performance.now() - start < LONGEST_MS && portal?.querySelector('[data-state="closed"]');
			if (leaves) timer = window.setTimeout(rest, 50);
			else asleep = rests;
		};
		timer = window.setTimeout(rest, rests ? REST_MS : 0);
		return () => clearTimeout(timer);
	});
</script>

<!-- Not inert, and no other style that the parts inside inherit: all of them would get a new style on the way out. What the browser
     skips is out of reach just the same. -->
<div class={['keep', !shown && 'away']}>
	{#if shown || !asleep}<div class="keep-in" out:stay>{@render children()}</div>{/if}
</div>

<style>
	.keep, .keep-in { height: 100%; }
	/* It lies over the other screen, so the clip lets the clicks through. */
	.keep.away { position: absolute; inset: 0; content-visibility: hidden; clip-path: inset(100%); }
</style>
