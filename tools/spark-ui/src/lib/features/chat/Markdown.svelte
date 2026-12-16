<script module lang="ts">
	import DOMPurify from 'dompurify';

	// The Markdown and code color libraries load with the first message, not with the app.
	let library: Promise<typeof import('./markdown')> | null = null;
	const markdown = () => (library ??= import('./markdown'));

	type Mermaid = typeof import('mermaid').default;
	let mermaid: Promise<Mermaid> | null = null;
	let counter = 0;
	// Mermaid draws one diagram at a time. The diagrams of the window, by theme and source: a message drawn again gets them at once.
	let queue: Promise<unknown> = Promise.resolve();
	const diagrams = new Map<string, Promise<string | null>>();
	const finished = new Map<string, string | null>();

	// The diagram as clean SVG, or null when Mermaid cannot draw it. The labels are SVG text (htmlLabels: false): DOMPurify
	// removes the HTML that Mermaid puts in a foreignObject, so labels in HTML came out empty (8.3.2).
	function diagramOf(source: string, theme: 'dark' | 'default', font: string): Promise<string | null> {
		const key = `${theme}\n${source}`;
		let job = diagrams.get(key);
		if (job) return job;
		job = queue
			.then(async () => {
				mermaid ??= import('mermaid').then((module) => module.default);
				const drawer = await mermaid;
				drawer.initialize({ startOnLoad: false, securityLevel: 'strict', theme, htmlLabels: false, fontFamily: font });
				const id = `spark-diagram-${++counter}`;
				try {
					const { svg } = await drawer.render(id, source);
					return DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true, html: true }, ADD_TAGS: ['foreignObject'] });
				} catch {
					document.getElementById(`d${id}`)?.remove();
					return null;
				}
			})
			.then((result) => {
				finished.set(key, result);
				return result;
			});
		queue = job.catch(() => undefined);
		diagrams.set(key, job);
		return job;
	}

	const knownDiagram = (source: string, theme: 'dark' | 'default') => finished.get(`${theme}\n${source}`);
</script>

<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import { endsInFence, splitBlocks } from './blocks';
	import { useChat } from './chat.svelte';
	import { createPreview, removePreview } from './preview';

	// One message as Markdown (3.21): code with colors and a copy button, math, links that open outside,
	// HTML code shown as a page in a closed frame (3.23, 8.3.3) and Mermaid diagrams with a zoom (3.22, 8.3.2).
	// While an answer streams the text is rendered again at most once a frame, and only its last block: the blocks
	// before it do not change any more. When the answer ends, the whole text is rendered once more as one piece.
	// A diagram is drawn as soon as its code block is closed, also while the answer goes on. An HTML page shows once its
	// block is closed and the answer went on to the next block: the last block is drawn again with every word, and a
	// page would load again each time.
	interface Props {
		text: string;
		// Single line breaks become line breaks, as people write in a chat.
		breaks?: boolean;
		streaming?: boolean;
		// Long code blocks start limited in height, with a scroll inside (Settings > Chat > Full height off).
		fold?: boolean;
	}

	let { text, breaks = true, streaming = false, fold = false }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const scope = useUiScope();
	const toast = useToast();
	const PAGE_MIN = 60;
	const PAGE_MAX = 640;
	const CODE = '.mermaid-block, .codeblock';
	let root = $state<HTMLElement | null>(null);
	let dirty = false;
	let running = false;
	// The blocks on the screen, with their nodes, and the line break choice they were rendered with.
	let drawn: { source: string; nodes: ChildNode[] }[] = [];
	let drawnBreaks: boolean | null = null;
	// What the reader chose for each page of this message, by its code: code or page, internet allowed, and its last height.
	const views = new Map<string, 'page' | 'code'>();
	const online = new Set<string>();
	const heights = new Map<string, number>();
	// Each code block by its place in the message: limited or full, and where its scroll is. The last block is drawn again
	// with every word, so a new block takes its place from here; a limited block that was at its end follows the end, as
	// the conversation does, until the reader scrolls it up (8.3.5).
	const CODE_MAX = 480;
	const codes = new Map<number, { folded: boolean; top: number; left: number; follow: boolean }>();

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
				const labels = { copy: i18n.t('chat.copy'), preview: i18n.t('chat.codePreview'), code: i18n.t('chat.codeView'), enlarge: i18n.t('chat.codeEnlarge'), diagram: i18n.t('chat.diagram'), diagramWait: i18n.t('chat.diagramWait'), fold: i18n.t('chat.codeFold') };
				await draw(streaming ? splitBlocks(text) : [text], (source) => renderMarkdown(source, labels, breaks));
				// While words keep coming the loop goes on, so the diagrams and pages are drawn here, not only at its end.
				decorate();
			}
		} finally {
			running = false;
		}
		await tick();
		decorate();
	}

	$effect(() => {
		void text;
		void breaks;
		void streaming;
		void render();
	});

	const nodesOf = (item: { nodes: ChildNode[] } | undefined) => item?.nodes ?? [];
	const inside = (nodes: ChildNode[], element: Element) => nodes.some((node) => node === element || node.contains(element));

	// The code block that the answer is still writing: the last one of the last block, while its fence is open.
	function openCode(): Element | null {
		const last = drawn.at(-1);
		if (!streaming || !last || !endsInFence(last.source)) return null;
		let found: Element | null = null;
		for (const node of last.nodes) {
			if (!(node instanceof Element)) continue;
			if (node.matches(CODE)) found = node;
			const within = node.querySelectorAll(CODE);
			if (within.length) found = within[within.length - 1] ?? found;
		}
		return found;
	}

	function decorate() {
		const element = root;
		if (!element) return;
		const open = openCode();
		const last = streaming ? nodesOf(drawn.at(-1)) : [];
		for (const block of element.querySelectorAll<HTMLElement>('.mermaid-block:not([data-drawn])')) if (block !== open) void drawDiagram(block);
		for (const block of element.querySelectorAll<HTMLElement>('.codeblock[data-page]:not([data-ready])')) if (block !== open && !inside(last, block)) setUpPage(block);
		element.querySelectorAll<HTMLElement>('.codeblock').forEach(place);
	}

	const codeState = (index: number) => {
		let state = codes.get(index);
		if (!state) codes.set(index, (state = { folded: fold, top: 0, left: 0, follow: true }));
		return state;
	};

	// A code block that is new on the screen gets its height, its button and its scroll back.
	function place(block: HTMLElement, index: number) {
		if (block.dataset.placed !== undefined) return;
		block.dataset.placed = '';
		const state = codeState(index);
		setFold(block, state.folded);
		const pre = block.querySelector('pre');
		if (!pre) return;
		// The button shows only when the code is longer than the limit.
		block.dataset.long = String(pre.scrollHeight > CODE_MAX + 2);
		pre.scrollLeft = state.left;
		if (state.folded) pre.scrollTop = state.follow ? pre.scrollHeight : state.top;
	}

	function setFold(block: HTMLElement, folded: boolean) {
		block.dataset.folded = String(folded);
		const button = block.querySelector<HTMLButtonElement>('[data-fold]');
		if (!button) return;
		button.setAttribute('aria-expanded', String(!folded));
		button.textContent = i18n.t(folded ? 'chat.codeUnfold' : 'chat.codeFold');
	}

	const indexOf = (block: Element) => [...(root?.querySelectorAll('.codeblock') ?? [])].indexOf(block);

	// The reader scrolls a limited block: it keeps its place, and it follows the end again only at its end.
	$effect(() => {
		const element = root;
		if (!element) return;
		const scrolled = (event: Event) => {
			const pre = event.target;
			if (!(pre instanceof HTMLElement) || pre.tagName !== 'PRE' || !pre.parentElement?.matches('.codeblock[data-folded="true"]')) return;
			const state = codeState(indexOf(pre.parentElement));
			state.top = pre.scrollTop;
			state.left = pre.scrollLeft;
			state.follow = pre.scrollHeight - pre.scrollTop - pre.clientHeight <= 2;
		};
		// A wheel up leaves the end at once: the block may be drawn again before its scroll event comes.
		const wheel = (event: WheelEvent) => {
			const pre = event.target instanceof Element ? event.target.closest('.codeblock[data-folded="true"] pre') : null;
			if (!(pre instanceof HTMLElement) || !pre.parentElement || event.deltaY >= 0 || pre.scrollTop <= 0) return;
			const state = codeState(indexOf(pre.parentElement));
			state.follow = false;
			state.top = Math.max(0, pre.scrollTop + event.deltaY);
		};
		element.addEventListener('scroll', scrolled, true);
		element.addEventListener('wheel', wheel, { capture: true, passive: true });
		return () => {
			element.removeEventListener('scroll', scrolled, true);
			element.removeEventListener('wheel', wheel, true);
		};
	});

	const theme = () => (scope.theme === 'dark' ? 'dark' : 'default');

	async function drawDiagram(block: HTMLElement) {
		const source = block.dataset.source ?? block.querySelector('pre')?.textContent ?? '';
		const look = theme();
		block.dataset.drawn = look;
		block.dataset.source = source;
		// A diagram drawn before comes back at once, so a message drawn again does not flash its code.
		const known = knownDiagram(source, look);
		const svg = known !== undefined ? known : await diagramOf(source, look, root ? getComputedStyle(root).fontFamily : 'sans-serif');
		if (!block.isConnected || block.dataset.drawn !== look) return;
		if (svg === null) {
			block.querySelector('.diagram-wait')?.remove();
			if (block.querySelector('.diagram-failed')) return;
			const note = document.createElement('p');
			note.className = 'muted diagram-failed';
			note.textContent = i18n.t('chat.diagramFailed');
			block.prepend(note);
			return;
		}
		// The picture is one image for a screen reader; the zoom button stays outside it, so it can be reached.
		const art = document.createElement('div');
		art.className = 'diagram-art';
		art.setAttribute('role', 'img');
		art.setAttribute('aria-label', i18n.t('chat.diagram'));
		art.innerHTML = svg;
		const zoom = document.createElement('button');
		zoom.type = 'button';
		zoom.className = 'btn btn-ghost btn-sm diagram-zoom';
		zoom.dataset.zoom = '';
		zoom.textContent = i18n.t('chat.diagramZoom');
		block.replaceChildren(art, zoom);
	}

	// A new theme draws the diagrams again in its colors.
	$effect(() => {
		const look = theme();
		untrack(() => {
			for (const block of root?.querySelectorAll<HTMLElement>('.mermaid-block[data-drawn]') ?? []) {
				if (block.dataset.drawn === look) continue;
				const wait = document.createElement('p');
				wait.className = 'diagram-wait';
				wait.textContent = i18n.t('chat.diagramWait');
				const pre = document.createElement('pre');
				pre.textContent = block.dataset.source ?? '';
				block.replaceChildren(wait, pre);
				void drawDiagram(block);
			}
		});
	});

	const codeOf = (block: Element) => block.querySelector('pre')?.textContent ?? '';

	function setUpPage(block: HTMLElement) {
		block.dataset.ready = '';
		show(block, views.get(codeOf(block)) ?? 'page');
	}

	// Shows the page or its code. The page is a closed frame (preview.ts); the code stays in its <pre> for copy.
	function show(block: HTMLElement, view: 'page' | 'code') {
		const code = codeOf(block);
		const pre = block.querySelector('pre');
		for (const button of block.querySelectorAll<HTMLButtonElement>('[data-view]')) button.setAttribute('aria-pressed', String((button.value === 'preview') === (view === 'page')));
		const holder = block.querySelector<HTMLElement>('.page-view');
		block.dataset.view = view;
		if (view === 'code') {
			if (pre) pre.hidden = false;
			const frame = holder?.querySelector('iframe');
			if (frame) removePreview(frame);
			holder?.remove();
			return;
		}
		if (pre) pre.hidden = true;
		if (holder) return;
		const box = document.createElement('div');
		box.className = 'page-view';
		const frame = createPreview(code, {
			online: online.has(code),
			title: i18n.t('chat.codePreview'),
			onHeight: (height) => {
				const value = Math.min(PAGE_MAX, Math.max(PAGE_MIN, height));
				heights.set(code, value);
				frame.style.height = `${value}px`;
			},
			onBlocked: () => offerNetwork(block, box, code)
		});
		frame.style.height = `${heights.get(code) ?? 160}px`;
		box.append(frame);
		block.append(box);
	}

	// The page tried to load a file from the internet. The reader can allow it, for this page only.
	function offerNetwork(block: HTMLElement, box: HTMLElement, code: string) {
		if (online.has(code) || box.querySelector('.page-net')) return;
		const bar = document.createElement('div');
		bar.className = 'page-net';
		// The code block is left to right; the note is in the language of the app.
		bar.dir = document.documentElement.dir || 'ltr';
		const note = document.createElement('span');
		note.textContent = i18n.t('chat.previewBlocked');
		const allow = document.createElement('button');
		allow.type = 'button';
		allow.className = 'btn btn-sm page-allow';
		allow.dataset.allowNet = '';
		allow.textContent = i18n.t('chat.previewAllowNet');
		bar.append(note, allow);
		box.prepend(bar);
	}

	function allowNetwork(block: HTMLElement) {
		const code = codeOf(block);
		online.add(code);
		const holder = block.querySelector<HTMLElement>('.page-view');
		const frame = holder?.querySelector('iframe');
		if (frame) removePreview(frame);
		holder?.remove();
		show(block, 'page');
		block.querySelector<HTMLElement>('.page-view iframe')?.focus();
	}

	// The buttons inside the rendered text: copy code, page or code, open a page large, allow the internet, enlarge a diagram.
	$effect(() => {
		const element = root;
		if (!element) return;
		const click = (event: MouseEvent) => {
			const target = event.target as HTMLElement;
			const button = target.closest<HTMLElement>('[data-copy], [data-view], [data-enlarge], [data-fold], [data-allow-net], [data-zoom]');
			if (!button) return;
			if ('zoom' in button.dataset) {
				const svg = button.closest('.mermaid-block')?.querySelector('svg')?.outerHTML;
				if (svg) chat.viewer = { kind: 'diagram', svg };
				return;
			}
			const block = button.closest<HTMLElement>('.codeblock');
			if (!block) return;
			const code = codeOf(block);
			if ('view' in button.dataset) {
				const view = (button as HTMLButtonElement).value === 'preview' ? 'page' : 'code';
				views.set(code, view);
				show(block, view);
				return;
			}
			if ('fold' in button.dataset) {
				const state = codeState(indexOf(block));
				state.folded = !state.folded;
				state.follow = true;
				setFold(block, state.folded);
				const pre = block.querySelector('pre');
				if (pre && state.folded) pre.scrollTop = pre.scrollHeight;
				return;
			}
			if ('enlarge' in button.dataset) {
				chat.viewer = { kind: 'html', code, online: online.has(code) };
				return;
			}
			if ('allowNet' in button.dataset) {
				allowNetwork(block);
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
	.md :global(.codeblock pre) { margin: 0; padding: 12px 14px; font: 13px/1.65 var(--font-mono); overflow: auto; }
	/* A limited block scrolls inside; the scroll stays with the code, not with the conversation. */
	.md :global(.codeblock[data-folded="true"] pre) { max-height: 480px; overscroll-behavior: contain; }
	.md :global(.codeblock:not([data-long="true"]) [data-fold]), .md :global(.codeblock[data-view="page"] [data-fold]) { display: none; }
	.md :global(.codeblock pre:focus-visible) { outline-offset: -2px; }
	.md :global(.mermaid-block) { position: relative; margin-block: 4px 12px; margin-inline: 0; padding: 12px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); overflow: auto; text-align: center; }
	.md :global(.mermaid-block pre) { margin: 0; text-align: start; direction: ltr; font: 12.5px/1.6 var(--font-mono); white-space: pre-wrap; }
	.md :global(.mermaid-block svg) { max-width: 100%; height: auto; }
	.md :global(.diagram-zoom) { position: absolute; top: 6px; inset-inline-end: 6px; }
	.md :global(.diagram-failed) { font-size: 12.5px; margin-block: 0 6px; margin-inline: 0; text-align: start; }
	.md :global(.diagram-wait) { display: flex; align-items: center; gap: 8px; margin-block: 0 8px; margin-inline: 0; font-size: 12.5px; color: var(--text-2); text-align: start; }
	/* The buttons of a page wait until its block is closed. */
	.md :global(.codeblock[data-page]:not([data-ready]) .view-toggle), .md :global(.codeblock[data-page]:not([data-ready]) [data-enlarge]) { display: none; }
	.md :global(.view-toggle) { display: inline-flex; gap: 2px; padding: 2px; border-radius: 9px; background: var(--surface-2); }
	.md :global(.view-toggle .btn) { height: 26px; padding-inline: 10px; }
	.md :global(.view-toggle .btn[aria-pressed="true"]) { background: var(--surface); color: var(--text); box-shadow: var(--shadow-sm); }
	.md :global(.view-toggle .btn[aria-pressed="false"]) { color: var(--text-2); }
	.md :global(.page-view) { background: #FFFFFF; }
	.md :global(.page-view iframe) { display: block; width: 100%; border: 0; background: #FFFFFF; }
	.md :global(.page-net) { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 14px; font-size: 12.5px; color: var(--text); background: var(--layer); border-bottom: 1px solid var(--border); }
	.md :global(.page-allow) { border-color: var(--control-border); background: var(--surface); }
	/* The final answer in a box (\boxed of LaTeX): a clear frame in the accent color, with room around it. */
	.md :global(.katex .fbox) { border-color: var(--accent) !important; border-width: 0.09em !important; border-radius: 0.25em; }
	.md :global(.katex .boxpad) { padding-inline: 0.45em; }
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
