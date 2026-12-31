<script lang="ts">
	import { useI18n } from '$lib/state/ui-scope';
	import { tip } from '../tip';
	import Icon from './Icon.svelte';

	// The "?" beside a name. Its explanation floats over the page (TipHost.svelte), so nothing on the screen moves. It is quiet until
	// the pointer or the keyboard comes near it.
	interface Props {
		// What it explains, for a screen reader.
		name: string;
		text: string;
		// The question itself, where there is no name beside the sign.
		words?: string;
	}

	let { name, text, words }: Props = $props();
	const i18n = useI18n();
</script>

<button type="button" class={['ask', words && 'words']} aria-label={words ? undefined : i18n.t('common.explain', { name })} {...tip(text)} data-tip-kind="help"><Icon name="help" />{words}</button>

<style>
	/* It is as tall as a line of text, and its place to press is a little larger. */
	.ask { flex: none; position: relative; display: inline-grid; place-items: center; width: 24px; height: 24px; margin-block: -3px; border-radius: var(--r-s); color: var(--text-2); vertical-align: middle; cursor: help; transition: background var(--m-fast), color var(--m-fast); }
	.ask:hover, .ask:focus-visible { background: var(--fill); color: var(--text); }
	.ask :global(svg.i) { width: 15px; height: 15px; opacity: .8; transition: opacity var(--m-fast); }
	.ask:hover :global(svg.i), .ask:focus-visible :global(svg.i), :global(.srow:is(:hover, :focus-within)) .ask :global(svg.i) { opacity: 1; }
	.ask.words { display: inline-flex; align-items: center; gap: 6px; width: auto; padding-inline: 6px; font-size: 13px; }
	@media (hover: none) { .ask :global(svg.i) { opacity: 1; } }
</style>
