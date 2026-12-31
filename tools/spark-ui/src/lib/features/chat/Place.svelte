<script lang="ts">
	import type { Snippet } from 'svelte';
	import Help from '$lib/design-system/components/Help.svelte';
	import Page from '$lib/design-system/components/Page.svelte';
	import { useI18n } from '$lib/state/ui-scope';
	import { chatPlaces, type ChatPlace } from './places';

	// A screen that stands in the place of the conversation: the prompt library or the recycle bin. The head of the chat has its
	// name, so its explanation and its button stand there too, and the screen itself starts with what it is about.
	interface Props {
		place: ChatPlace;
		// The end of the head of the chat (ChatHead.svelte).
		headEnd: HTMLElement | null;
		short?: string;
		help?: string;
		action?: Snippet;
		tools?: Snippet;
		children: Snippet;
	}

	let { place, headEnd, short, help, action, tools, children }: Props = $props();
	const i18n = useI18n();
	const top = $derived(short || tools ? about : undefined);
</script>

{#snippet about()}
	{#if short}<p class="page-sub">{short}</p>{/if}
	{@render tools?.()}
{/snippet}
{#if headEnd}
	<!-- The head stays when this screen leaves, so the parts leave it by themselves. -->
	<div class="place-parts" {@attach (node) => (headEnd.append(node), () => node.remove())}>
		{#if help}<Help name={i18n.t(chatPlaces[place].title)} text={help} />{/if}
		{#if action}<div class="act">{@render action()}</div>{/if}
	</div>
{/if}
<Page section head={top} {children} />

<style>
	.place-parts { flex: 1; min-width: 0; display: flex; align-items: center; }
	.act { margin-inline-start: auto; }
	.page-sub { margin: 0 0 14px; }
</style>
