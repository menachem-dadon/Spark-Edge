<script lang="ts">
	import type { Snippet } from 'svelte';
	import { useCopied } from '../copied.svelte';
	import Button from './Button.svelte';

	interface Props {
		// What the copy button copies. The shown code can have colors, so it is a snippet of its own.
		text: string;
		title?: string;
		copyLabel: string;
		// False when the copy did not work.
		onCopy: (text: string) => Promise<boolean>;
		// File tabs in place of the title.
		head?: Snippet;
		children?: Snippet;
		id?: string;
	}

	let { text, title = '', copyLabel, onCopy, head, children, id }: Props = $props();
	const copied = useCopied();
</script>

<div class="codeblock">
	<div class="codeblock-head">
		{#if head}{@render head()}{:else}<span>{title}</span>{/if}
		<Button size="sm" variant="ghost" icon={copied.icon()} onclick={() => void onCopy(text).then((done) => done && copied.mark())}>{copyLabel}</Button>
	</div>
	<!-- A long line scrolls inside, and the keyboard must reach it. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<pre {id} tabindex="0">{#if children}{@render children()}{:else}{text}{/if}</pre>
</div>

<style>
	.codeblock { direction: ltr; border: 1px solid transparent; border-radius: var(--r-s); overflow: hidden; background: var(--inner); }
	.codeblock-head { display: flex; align-items: center; justify-content: space-between; padding-block: 6px 0; padding-inline: 14px 6px; font-size: 12px; color: var(--text-2); background: transparent; }
	pre { margin: 0; padding: 6px 14px 12px; font: 13px/1.65 var(--font-mono); overflow: auto; }
	pre :global(.tok-c) { color: var(--accent); }
	pre :global(.tok-f) { color: var(--brand); }
	pre :global(.tok-n) { color: var(--success); }
</style>
