<script lang="ts">
	import Icon from '$lib/design-system/components/Icon.svelte';

	let { id }: { id: string } = $props();

	const marks: Record<string, string> = {
		'claude-code': 'claudecode-color.svg',
		'claude-desktop': 'claude-color.svg',
		codex: 'codex-color.svg',
		'codex-desktop': 'codex-color.svg',
		opencode: 'opencode.svg',
		'opencode-desktop': 'opencode.svg',
		continue: 'continue.png',
		smartiai: 'smartiai.png',
		openclaw: 'openclaw-color.svg',
		aider: 'aider.png',
		pi: 'pi.svg',
		cline: 'cline.svg',
		'kilo-code': 'kilocode.svg',
		goose: 'goose.svg',
		'hermes-agent': 'hermesagent.svg'
	};
	const files = import.meta.glob<string>('../../assets/agents/*.{svg,png}', { query: '?url', import: 'default', eager: true });
	const url = $derived(files['../../assets/agents/' + marks[id]]);
	const mono = $derived(['opencode', 'opencode-desktop', 'pi', 'cline', 'kilo-code', 'goose', 'hermes-agent'].includes(id));
</script>

<span class="app-tile brand" aria-hidden="true">
	{#if url && mono}
		<span class="mono" style:--mark="url({url})"></span>
	{:else if url}
		<img src={url} alt="" draggable="false" />
	{:else}
		<Icon name="agents" />
	{/if}
</span>

<style>
	.brand { background: var(--surface-2); color: var(--text); }
	img, .mono { width: 68%; height: 68%; display: block; }
	img { object-fit: contain; }
	.mono { background: currentColor; mask: var(--mark) center / contain no-repeat; }
</style>
