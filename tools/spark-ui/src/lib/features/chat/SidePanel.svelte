<script lang="ts">
	import type { Snippet } from 'svelte';
	import Icon from '$lib/design-system/components/Icon.svelte';
	import IconButton from '$lib/design-system/components/IconButton.svelte';
	import type { IconName } from '$lib/design-system/icons';
	import { sheet } from '$lib/design-system/motion';
	import { useUiScope } from '$lib/state/ui-scope';

	// Something to look at beside the conversation, which stays in sight and in use: an artifact or an attached file.
	interface Props {
		icon: IconName;
		title: string;
		// A short word for what it is, beside the title.
		kind?: string;
		closeLabel: string;
		// In a narrow window the panel lies over the conversation.
		covering: boolean;
		// The key of the artifact that it shows.
		artifact?: string;
		ref?: HTMLElement | null;
		onClose: () => void;
		children: Snippet;
	}

	let { icon, title, kind, closeLabel, covering, artifact, ref = $bindable(null), onClose, children }: Props = $props();
	const uid = $props.id();
	const scope = useUiScope();

	// It does not come in again with a screen that was behind another one.
	function side(node: HTMLElement): ReturnType<typeof sheet> {
		const way = sheet(node);
		return (options) => (scope.asleep ? { duration: 0, css: () => '' } : way(options));
	}

	function keydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.defaultPrevented) return;
		event.preventDefault();
		onClose();
	}
</script>

<!-- Esc is a shortcut; the panel has a close button. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<aside bind:this={ref} id="chat-side" class="side-panel" role={covering ? 'dialog' : undefined} aria-labelledby="{uid}-name" data-artifact={artifact} onkeydown={keydown} transition:side|global>
	<div class="side-head">
		<span class="at"><Icon name={icon} /></span>
		<h2 id="{uid}-name"><bdi>{title}</bdi></h2>
		{#if kind}<span class="pill pill-off">{kind}</span>{/if}
		<IconButton size="sm" icon="x" label={closeLabel} data-side-close onclick={onClose} />
	</div>
	{@render children()}
</aside>

<style>
	.side-panel { display: flex; flex-direction: column; min-width: 0; min-height: 0; border-inline-start: 1px solid var(--border); background: var(--layer); will-change: transform; }
	.side-head { height: 52px; flex: none; display: flex; align-items: center; gap: 10px; padding-inline: 14px 8px; border-bottom: 1px solid var(--border); background: var(--surface); }
	.at { width: 30px; height: 30px; border-radius: var(--r-s); display: grid; place-items: center; background: var(--inner); border: 1px solid transparent; color: var(--accent); flex: none; }
	.at :global(svg.i) { width: 16px; height: 16px; }
	h2 { flex: 1; min-width: 0; margin: 0; font-size: 14px; font-weight: 600; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
</style>
