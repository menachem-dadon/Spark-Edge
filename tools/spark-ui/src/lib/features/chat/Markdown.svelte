<script module lang="ts">
	// The Markdown and code color libraries load with the first message, not with the app.
	let library: Promise<typeof import('./markdown')> | null = null;
	const markdown = () => (library ??= import('./markdown'));
</script>

<script lang="ts">
	import DOMPurify from 'dompurify';
	import { tick } from 'svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import { splitBlocks } from './blocks';
	import { useChat } from './chat.svelte';

	// One message as Markdown (3.21): code with colors and a copy button, math, links that open outside,
	// HTML code with a preview (3.23) and Mermaid diagrams drawn after the text with a zoom (3.22).
	// While an answer streams the text is rendered again at most once a frame, and only its last block: the blocks
	// before it do not change any more. When the answer ends, the whole text is rendered once more as one piece.
	interface Props {
		text: string;
		// Single line breaks become line breaks, as people write in a chat.
		breaks?: boolean;
		streaming?: boolean;
	}

	let { text, breaks = true, streaming = false }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const scope = useUiScope();
	const toast = useToast();
	let root = $state<HTMLElement | null>(null);
	let dirty = false;
	let running = false;
	// The blocks on the screen, with their nodes, and the line break choice they were rendered with.
	let drawn: { source: string; nodes: ChildNode[] }[] = [];
	let drawnBreaks: boolean | null = null;

	async function draw(blocks: string[], render: (source: string) => Promise<string>) {
		const element = root;
		if (!element) return;
		let same = 0;
		if (drawnBreaks === breaks) while (same < drawn.length && same < blocks.length && drawn[same]?.source === blocks[same]) same += 1;
		// The new blocks are ready before the old ones go, so the text never flashes empty.
		const fresh = await Promise.all(blocks.slice(same).map(render));
		for (const item of drawn.splice(same)) for (const node of item.nodes) node.remove();
		fresh.forEach((html, index) => {
			const template = document.createElement('template');
			template.innerHTML = html;
			drawn.push({ source: blocks[same + index] ?? '', nodes: [...template.content.childNodes] });
			element.append(template.content);
		});
		drawnBreaks = breaks;
		// The text is on the screen: its height is true from now on (the list of a long conversation measures it).
		element.dataset.ready = '';
	}

	async function render() {
		dirty = true;
		if (running) return;
		running = true;
		try {
			while (dirty) {
				dirty = false;
				await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
				const { renderMarkdown } = await markdown();
				const labels = { copy: i18n.t('chat.copy'), preview: i18n.t('chat.codePreview'), diagram: i18n.t('chat.diagram') };
				await draw(streaming ? splitBlocks(text) : [text], (source) => renderMarkdown(source, labels, breaks));
			}
		} finally {
			running = false;
		}
		await tick();
		void drawDiagrams();
	}

	$effect(() => {
		void text;
		void breaks;
		void streaming;
		void render();
	});

	type Mermaid = typeof import('mermaid').default;
	let mermaid: Promise<Mermaid> | null = null;
	let counter = 0;
	// Diagrams already drawn, by their source: when the answer ends and is rendered again whole, they come back at once.
	const diagrams = new Map<string, string>();

	async function drawDiagrams() {
		// The last block of an answer still being written may hold half a diagram: it waits for the rest.
		const open = streaming ? (drawn.at(-1)?.nodes ?? []) : [];
		const blocks = [...(root?.querySelectorAll<HTMLElement>('.mermaid-block:not([data-drawn])') ?? [])].filter((block) => {
			if (open.some((node) => node.contains(block))) return false;
			const done = diagrams.get(block.querySelector('pre')?.textContent ?? '');
			if (done === undefined) return true;
			block.dataset.drawn = '1';
			block.innerHTML = done;
			return false;
		});
		if (!blocks.length) return;
		mermaid ??= import('mermaid').then((module) => module.default);
		const library = await mermaid;
		library.initialize({ startOnLoad: false, securityLevel: 'strict', theme: scope.theme === 'dark' ? 'dark' : 'default' });
		for (const block of blocks) {
			block.dataset.drawn = '1';
			const source = block.querySelector('pre')?.textContent ?? '';
			try {
				const { svg } = await library.render(`spark-diagram-${++counter}`, source);
				const clean = DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true, html: true }, ADD_TAGS: ['foreignObject'] });
				block.innerHTML = clean;
				const zoom = document.createElement('button');
				zoom.type = 'button';
				zoom.className = 'btn btn-ghost btn-sm diagram-zoom';
				zoom.dataset.zoom = '';
				zoom.textContent = i18n.t('chat.diagramZoom');
				block.append(zoom);
				diagrams.set(source, block.innerHTML);
			} catch {
				const note = document.createElement('p');
				note.className = 'muted diagram-failed';
				note.textContent = i18n.t('chat.diagramFailed');
				block.prepend(note);
				document.getElementById(`dspark-diagram-${counter}`)?.remove();
			}
		}
	}

	// The buttons inside the rendered text: copy code, preview HTML, enlarge a diagram.
	$effect(() => {
		const element = root;
		if (!element) return;
		const click = (event: MouseEvent) => {
			const target = event.target as HTMLElement;
			const button = target.closest<HTMLElement>('[data-copy], [data-preview], [data-zoom]');
			if (!button) return;
			if ('zoom' in button.dataset) {
				const svg = button.closest('.mermaid-block')?.querySelector('svg')?.outerHTML;
				if (svg) chat.viewer = { kind: 'diagram', svg };
				return;
			}
			const code = button.closest('.codeblock')?.querySelector('pre')?.textContent ?? '';
			if ('preview' in button.dataset) {
				chat.viewer = { kind: 'html', code };
				return;
			}
			navigator.clipboard
				.writeText(code)
				.then(() => toast.show(i18n.t('chat.codeCopied')))
				.catch(() => toast.show(i18n.t('chat.copyFailed'), { tone: 'error' }));
		};
		element.addEventListener('click', click);
		return () => element.removeEventListener('click', click);
	});
</script>

<!-- The nodes inside come from the rendered and cleaned Markdown (see draw). -->
<div class="md" bind:this={root}></div>

<style>
	.md :global(p) { margin: 0 0 10px; }
	.md :global(p:last-child) { margin-bottom: 0; }
	.md :global(ul), .md :global(ol) { margin: 0 0 10px; padding-inline-start: 22px; }
	.md :global(li) { margin-bottom: 4px; }
	.md :global(h1), .md :global(h2), .md :global(h3), .md :global(h4) { font-family: var(--font-display); line-height: 1.35; margin: 16px 0 8px; }
	.md :global(h1) { font-size: 1.35em; }
	.md :global(h2) { font-size: 1.2em; }
	.md :global(h3), .md :global(h4) { font-size: 1.05em; }
	.md :global(a) { color: var(--accent); }
	.md :global(blockquote) { margin: 0 0 10px; padding-inline-start: 14px; border-inline-start: 3px solid var(--border); color: var(--text-2); }
	.md :global(hr) { border: 0; border-top: 1px solid var(--border); margin: 14px 0; }
	.md :global(table) { border-collapse: collapse; margin: 0 0 12px; font-size: .92em; display: block; overflow-x: auto; max-width: 100%; }
	.md :global(th), .md :global(td) { border: 1px solid var(--border); padding: 6px 10px; text-align: start; }
	.md :global(th) { background: var(--layer); font-weight: 600; }
	.md :global(:not(pre) > code) { font: .86em var(--font-mono); background: var(--surface-2); padding: 1px 6px; border-radius: 6px; direction: ltr; unicode-bidi: isolate; }
	.md :global(.codeblock) { direction: ltr; border: 1px solid var(--border); border-radius: 12px; overflow: hidden; margin: 4px 0 12px; background: var(--code-bg); }
	.md :global(.codeblock-head) { display: flex; align-items: center; gap: 4px; padding-block: 4px; padding-inline: 14px 6px; font-size: 12px; color: var(--text-2); border-bottom: 1px solid var(--border); background: var(--layer); }
	.md :global(.codeblock-head span) { margin-inline-end: auto; }
	.md :global(.codeblock pre) { margin: 0; padding: 12px 14px; font: 13px/1.65 var(--font-mono); overflow: auto; max-height: var(--code-max, 480px); }
	.md :global(.codeblock pre:focus-visible) { outline-offset: -2px; }
	.md :global(.mermaid-block) { position: relative; margin-block: 4px 12px; margin-inline: 0; padding: 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); overflow: auto; text-align: center; }
	.md :global(.mermaid-block pre) { margin: 0; text-align: start; direction: ltr; font: 12.5px/1.6 var(--font-mono); white-space: pre-wrap; }
	.md :global(.mermaid-block svg) { max-width: 100%; height: auto; }
	.md :global(.diagram-zoom) { position: absolute; top: 6px; inset-inline-end: 6px; }
	.md :global(.diagram-failed) { font-size: 12.5px; margin-block: 0 6px; margin-inline: 0; text-align: start; }
	.md :global(.btn) { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 30px; padding-inline: 10px; border-radius: 8px; font-size: 12.5px; font-weight: 500; border: 1px solid transparent; background: transparent; color: var(--text); white-space: nowrap; }
	.md :global(.btn svg.i) { width: 16px; height: 16px; }
	.md :global(.btn:hover) { background: var(--fill-hover); }
	/* Code colors of highlight.js, in the token colors of the prototype. */
	.md :global(.hljs-keyword), .md :global(.hljs-built_in), .md :global(.hljs-title) { color: var(--accent); }
	.md :global(.hljs-string), .md :global(.hljs-attr), .md :global(.hljs-symbol) { color: var(--brand); }
	.md :global(.hljs-number), .md :global(.hljs-literal), .md :global(.hljs-type) { color: var(--success); }
	.md :global(.hljs-comment), .md :global(.hljs-quote) { color: var(--text-2); font-style: italic; }
	.md :global(.hljs-meta), .md :global(.hljs-params) { color: var(--warning); }
</style>
