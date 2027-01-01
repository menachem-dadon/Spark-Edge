<script module lang="ts">
	// The height of a page by its code, so a page that shows again takes its room at once.
	const pageHeights = new Map<string, number>();
	const PAGES_KEPT = 200;
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { stretch } from '$lib/design-system/column';
	import { COPIED_MS } from '$lib/design-system/copied.svelte';
	import { icons } from '$lib/design-system/icons';
	import { useToast } from '$lib/design-system/toast.svelte';
	import { useI18n, useUiScope } from '$lib/state/ui-scope';
	import { ARTIFACT_ICONS, drawingPage, matchBlocks, type MadeBlock } from './artifacts';
	import type { MarkdownBlock, MarkdownLabels } from './markdown';
	import type { Pace } from './pace.svelte';
	import { loadMarkdown, markdownNow } from './markdown-library';
	import { needsMathNormalization } from './math-text';
	import { diagramNow, diagramOf } from './mermaid';
	import { useChat } from './chat.svelte';
	import { createPreview, removePreview } from './preview';

	interface Props {
		text: string;
		// Single line breaks become line breaks, as people write in a chat.
		breaks?: boolean;
		streaming?: boolean;
		// The even stream that the text of an answer comes from. It gives the last letters their color.
		pace?: Pace;
		// Long code blocks start limited in height, with a scroll inside (Settings > Chat > Full height off).
		fold?: boolean;
		followCode?: boolean;
		// The code blocks that are pages, drawings or diagrams with a name, in the order of the text.
		made?: readonly MadeBlock[];
		onBeside?: (item: MadeBlock) => void;
	}

	let { text, breaks = true, streaming = false, pace, fold = false, followCode = false, made = [], onBeside }: Props = $props();
	const chat = useChat();
	const i18n = useI18n();
	const scope = useUiScope();
	const toast = useToast();
	const PAGE_MIN = 60;
	const PAGE_MAX = 640;
	const CODE = '.codeblock, .mermaid-block';
	const CODE_MAX = 480;
	let root = $state<HTMLElement | null>(null);
	type Block = { source: string; nodes: ChildNode[] };
	let drawn = new Map<number, Block>();
	const scrolling = new WeakMap<HTMLElement, { follow: boolean; top: number }>();
	const diagramSources = new WeakMap<HTMLElement, string>();
	const diagramJobs = new WeakMap<HTMLElement, symbol>();
	const online = new Set<string>();
	const madeItems = new WeakMap<HTMLElement, MadeBlock>();

	function codeBlocks(nodes: ChildNode[]): HTMLElement[] {
		return nodes.flatMap((node) => node instanceof HTMLElement
			? [...(node.matches(CODE) ? [node] : []), ...node.querySelectorAll<HTMLElement>(CODE)] : []);
	}

	function removeFrames(node: ChildNode) {
		if (node instanceof HTMLElement) node.querySelectorAll<HTMLIFrameElement>('.page-view iframe').forEach(removePreview);
	}

	function updateTail(current: Element, fresh: Element) {
		const previous = [...current.childNodes];
		const incoming = [...fresh.childNodes];
		let same = 0;
		while (previous[same]?.isEqualNode(incoming[same] ?? null)) same += 1;
		const oldText = previous[same];
		const newText = incoming[same];
		if (oldText instanceof Text && newText instanceof Text) {
			let prefix = 0;
			while (prefix < oldText.length && oldText.data[prefix] === newText.data[prefix]) prefix += 1;
			oldText.replaceData(prefix, oldText.length - prefix, newText.data.slice(prefix));
			same += 1;
		}
		previous.slice(same).forEach((node) => node.remove());
		current.append(...incoming.slice(same));
	}

	function sameOutsideCode(current: ChildNode, fresh: ChildNode, reused: Map<ChildNode, ChildNode>): boolean {
		const code = reused.get(fresh);
		if (code) return current === code;
		if (current.isEqualNode(fresh)) return true;
		return current.childNodes.length === fresh.childNodes.length &&
			current.cloneNode(false).isEqualNode(fresh.cloneNode(false)) &&
			[...current.childNodes].every((child, index) => sameOutsideCode(child, fresh.childNodes[index]!, reused));
	}

	function keepCode(block: HTMLElement, fresh: HTMLElement) {
		const code = fresh.querySelector('pre code');
		if (!code) return;
		const open = fresh.hasAttribute('data-open');
		const wasOpen = block.hasAttribute('data-open');
		block.toggleAttribute('data-open', open);
		if (block.matches('.mermaid-block')) {
			const source = codeOf(fresh);
			if (diagramSources.get(block) !== source || wasOpen !== open) resetDiagram(block, source);
			return;
		}
		const previous = block.querySelector('pre code');
		if (!previous || (wasOpen === open && previous.isEqualNode(code))) return;
		if (!previous.isEqualNode(code)) {
			previous.className = code.className;
			updateTail(previous, code);
		}
		if (block.hasAttribute('data-ready') && (open || block.dataset.view === 'page')) {
			show(block, 'code');
			delete block.dataset.ready;
		}
		return true;
	}

	let drawnSource = '';
	let drawnFormat = '';
	let drawnStreaming = false;

	// Letters that go on the last word or the last line change only the last text of the page: no sign among them can mean anything
	// in Markdown. So most of the drawings of an answer do not read its text again.
	const LETTERS = /^[\p{L}\p{M}\p{N} ,]+$/u;
	const WORD = /(\S{1,40})( *)$/u;
	function addLetters(element: HTMLElement, source: string, format: string): boolean {
		const added = source.slice(drawnSource.length);
		if (!drawnStreaming || drawnFormat !== format || !source.startsWith(drawnSource) || !LETTERS.test(added)) return false;
		const [, word, spaces] = WORD.exec(drawnSource) ?? [];
		let node: Node | null = element;
		while (node && !(node instanceof Text)) {
			if (node instanceof Element && node.matches('a, pre, button, svg, .katex')) return false;
			node = [...node.childNodes].findLast((child) => !(child instanceof Text) || child.data.trim()) ?? null;
		}
		// The page ends with the last word as it is written, so no sign before it waits for its end. A number alone does not give its
		// line a direction yet: the first letter after it does.
		if (!node || !word || !/\p{L}/u.test(word)) return false;
		const length = node.data.trimEnd().length;
		if (!node.data.slice(0, length).endsWith(word)) return false;
		node.replaceData(length, node.length - length, spaces + added);
		// The block keeps the text of its last reading, so the next one draws all of it again: its direction may be another one now.
		drawnSource = source;
		return true;
	}

	// Reparse the tail of an append. References and math normalization can change earlier offsets.
	function tailOf(source: string, active: boolean, format: string): { offset: number; lineBase: number } {
		const lookBack = active && drawnFormat === format && source.startsWith(drawnSource) && !/\[[^\]\r\n]+\]:/.test(source) &&
			!needsMathNormalization(source) ? ([...drawn.keys()].at(-2) ?? 0) : 0;
		const offset = lookBack ? source.lastIndexOf('\n', lookBack - 1) + 1 : 0;
		return { offset, lineBase: offset ? (source.slice(0, offset).match(/\r\n?|\n/g)?.length ?? 0) : 0 };
	}

	async function draw(element: HTMLElement, source: string, labels: MarkdownLabels, lineBreaks: boolean, active: boolean, signal: AbortSignal, format: string) {
		const { prepareMarkdown } = await loadMarkdown();
		if (signal.aborted) return;
		const { offset, lineBase } = tailOf(source, active, format);
		const blocks = await prepareMarkdown(source.slice(offset), labels, lineBreaks, offset, lineBase);
		if (!signal.aborted) put(element, source, blocks, offset, active, format);
	}

	// Changes only what the new blocks change. Text before the offset stays as it is.
	function put(element: HTMLElement, source: string, blocks: readonly MarkdownBlock[], offset: number, active: boolean, format: string) {
		const relabel = drawnFormat !== format;
		const first = !drawn.size;
		const prefix = [...drawn].filter(([key]) => key < offset);
		const suffix = [...drawn.keys()].filter((key) => key >= offset);
		const changed = new Set(suffix);
		const next = new Map<number, Block>();
		for (const block of blocks) {
			const item = drawn.get(block.key);
			if (item && item.source === block.source && !relabel) {
				next.set(block.key, item);
				changed.delete(block.key);
			}
		}
		const oldNodes = [...changed].flatMap((key) => drawn.get(key)!.nodes);
		const reusable = new Map(codeBlocks(oldNodes).map((block) => [block.dataset.codeKey, block]));
		const updatedCode = new Set<HTMLElement>();
		const positions = new Map<HTMLElement, { top: number; left: number }>();
		const focus = element.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
		for (const block of blocks) {
			if (next.has(block.key)) continue;
			const template = document.createElement('template');
			template.innerHTML = block.render();
			const previousNodes = drawn.get(block.key)?.nodes;
			const previous = previousNodes?.[0];
			const fresh = template.content.firstChild;
			if (previous instanceof HTMLParagraphElement && fresh instanceof HTMLParagraphElement &&
				previous.className === fresh.className && previous.dir === fresh.dir && template.content.childNodes.length === 1) {
				updateTail(previous, fresh);
				next.set(block.key, { source: block.source, nodes: [previous] });
				continue;
			}
			const substitutes = new Map<ChildNode, ChildNode>();
			for (const fresh of template.content.querySelectorAll<HTMLElement>(CODE)) {
				const old = reusable.get(fresh.dataset.codeKey);
				// The fence's language can still be in progress.
				if (!old || old.className !== fresh.className || old.dataset.page !== fresh.dataset.page ||
					old.querySelector('.codeblock-head > span')?.textContent !== fresh.querySelector('.codeblock-head > span')?.textContent) {
					updatedCode.add(fresh);
					continue;
				}
				const pre = old.querySelector<HTMLElement>('.codeblock > pre');
				if (pre && !pre.hidden) {
					readScroll(pre);
					positions.set(pre, { top: pre.scrollTop, left: pre.scrollLeft });
				}
				if (keepCode(old, fresh)) updatedCode.add(old);
				if (relabel) {
					const head = fresh.querySelector('.codeblock-head');
					if (head) old.querySelector('.codeblock-head')?.replaceWith(head);
					if (old.dataset.folded) setFold(old, old.dataset.folded === 'true');
					if (old.dataset.ready !== undefined) show(old, old.dataset.view === 'page' ? 'page' : 'code');
					if (old.matches('.mermaid-block')) resetDiagram(old, diagramSources.get(old) ?? '');
				}
				substitutes.set(fresh, old);
			}
			const incoming = [...template.content.childNodes];
			// Keep the parent connected while code inside a list or quote grows.
			if (substitutes.size && previousNodes?.length === incoming.length &&
				previousNodes.every((node, index) => sameOutsideCode(node, incoming[index]!, substitutes))) {
				next.set(block.key, { source: block.source, nodes: previousNodes });
				continue;
			}
			for (const [fresh, old] of substitutes) {
				if (fresh.parentNode !== template.content) fresh.replaceWith(old);
			}
			next.set(block.key, { source: block.source, nodes: [...template.content.childNodes].map((node) => substitutes.get(node) ?? node) });
		}
		const ordered = new Map(blocks.map(({ key }) => [key, next.get(key)!]));
		const nodes = [...ordered.values()].flatMap((item) => item.nodes);
		const wanted = new Set(nodes);
		for (const node of oldNodes) {
			if (wanted.has(node)) continue;
			removeFrames(node);
			node.remove();
		}
		const boundary = prefix.at(-1)?.[1].nodes.at(-1);
		let cursor = boundary ? boundary.nextSibling : element.firstChild;
		for (const node of nodes) {
			if (node === cursor) cursor = cursor.nextSibling;
			else element.insertBefore(node, cursor);
		}
		// A code block inside a list or quote can be moved into a new parent.
		for (const [pre, position] of positions) {
			if (pre.scrollTop !== position.top) pre.scrollTop = position.top;
			if (pre.scrollLeft !== position.left) pre.scrollLeft = position.left;
		}
		drawn = new Map([...prefix, ...ordered]);
		drawnSource = source;
		drawnFormat = format;
		element.dataset.ready = '';
		decorate(codeBlocks(nodes), (active || drawnStreaming) && followCode ? updatedCode : undefined, first);
		drawnStreaming = active;
		markMade();
		if (focus?.isConnected && document.activeElement !== focus) focus.focus({ preventScroll: true });
		pace?.drawn(element);
	}

	$effect(() => {
		const element = root;
		if (!element) return;
		const source = text;
		const active = streaming;
		const lineBreaks = breaks;
		const format = `${i18n.locale}:${lineBreaks}`;
		const labels = { copy: i18n.t('chat.copy'), preview: i18n.t('chat.codePreview'), code: i18n.t('chat.codeView'), enlarge: i18n.t('chat.codeEnlarge'), diagram: i18n.t('chat.diagram'), diagramWait: i18n.t('chat.diagramWait'), fold: i18n.t('chat.codeFold') };
		if (active && addLetters(element, source, format)) return untrack(() => pace?.drawn(element));
		// A message is drawn before its first picture when it can be. After that, once a frame: the even stream already does it.
		if (!drawn.size || (active && pace)) {
			const library = markdownNow();
			const { offset, lineBase } = tailOf(source, active, format);
			const blocks = active ? library?.markdownBlocks(source.slice(offset), labels, lineBreaks, offset, lineBase) : library?.finishedBlocks(source, labels, lineBreaks, i18n.locale);
			if (blocks) return untrack(() => put(element, source, blocks, offset, active, format));
		}
		const work = new AbortController();
		const frame = requestAnimationFrame(() => {
			void draw(element, source, labels, lineBreaks, active, work.signal, format);
		});
		return () => {
			work.abort();
			cancelAnimationFrame(frame);
		};
	});

	// On the first drawing the size observer below measures the code after the layout: a measure here costs a layout for each block.
	function decorate(blocks: Iterable<HTMLElement>, follow: Set<HTMLElement> | undefined, first: boolean) {
		for (const block of blocks) {
			if (block.matches('.mermaid-block')) {
				if (block.hasAttribute('data-open')) {
					if (!streaming && !block.dataset.diagnosis) showDiagramIssue(block, 'incomplete');
				} else if (!block.dataset.drawn) void drawDiagram(block);
				continue;
			}
			if (block.dataset.page && !block.hasAttribute('data-open') && !block.hasAttribute('data-ready')) setUpPage(block);
			if (first) scrollOf(block);
			else place(block, follow?.has(block));
		}
	}

	// The copy button shows a check mark for a moment.
	function showCopied(button: HTMLElement) {
		const icon = button.querySelector('svg.i');
		if (!icon) return;
		icon.innerHTML = icons.check;
		button.classList.add('copied');
		setTimeout(() => {
			icon.innerHTML = icons.copy;
			button.classList.remove('copied');
		}, COPIED_MS);
	}

	const svgIcon = (path: string) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${path}</svg>`;

	// The heads follow the artifacts of the conversation: a later answer adds a version, and one opens or closes beside it.
	const madeKey = $derived(JSON.stringify(made.map(({ key, version, name, count, open }) => [key, version, name, count, open])));
	$effect(() => {
		void madeKey;
		untrack(markMade);
	});

	function markMade() {
		if (!root || (!made.length && !root.querySelector('[data-made]'))) return;
		const blocks = [...root.querySelectorAll<HTMLElement>(CODE)].filter((block) => !block.hasAttribute('data-open') &&
			(block.matches('.mermaid-block, [data-page]') || /^(?:text|xml|htm)$/.test(block.querySelector('.codeblock-head > span')?.textContent ?? '')));
		const found = matchBlocks(blocks.map((block) => diagramSources.get(block) ?? codeOf(block)), made);
		const wanted = new Map(blocks.map((block, index) => [block, found[index]]));
		for (const block of root.querySelectorAll<HTMLElement>(CODE)) {
			const item = wanted.get(block);
			if (item) madeItems.set(block, item);
			else if (!madeItems.delete(block)) continue;
			drawHead(block);
		}
	}

	// The head of an artifact: what it is, and a button that opens it beside the conversation. A code block has a head with its own
	// buttons, and a diagram gets one. The small buttons lose their words, which stay as their names.
	function drawHead(block: HTMLElement) {
		const item = madeItems.get(block);
		const diagram = block.matches('.mermaid-block');
		let head = block.querySelector<HTMLElement>(':scope > .codeblock-head');
		if (!item) {
			delete block.dataset.made;
			if (diagram) {
				const zoom = head?.querySelector('[data-zoom]');
				head?.remove();
				if (zoom) block.append(zoom);
			} else head?.querySelectorAll('.made, [data-beside]').forEach((part) => part.remove());
			return;
		}
		if (!head) {
			head = document.createElement('div');
			head.className = 'codeblock-head';
			block.prepend(head);
		}
		if (diagram) {
			if (!head.querySelector('[data-copy]') && !block.querySelector('.diagram-actions')) head.append(diagramButton(i18n.t('chat.copy'), 'copy'));
			const zoom = block.querySelector<HTMLElement>(':scope > [data-zoom]');
			if (zoom) {
				head.querySelector('[data-zoom]')?.remove();
				head.prepend(zoom);
			}
		}
		for (const button of head.querySelectorAll<HTMLElement>('[data-copy], [data-enlarge], [data-zoom]')) {
			const label = button.textContent?.trim();
			if (!label) continue;
			button.setAttribute('aria-label', label);
			button.dataset.tip = label;
			button.innerHTML = svgIcon(icons['copy' in button.dataset ? 'copy' : 'expand']);
		}
		let what = head.querySelector<HTMLElement>('.made');
		if (!what) {
			what = document.createElement('div');
			what.className = 'made';
			what.innerHTML = '<div class="made-tile"></div><bdi class="made-name"></bdi><div class="made-sub"></div>';
			head.prepend(what);
		}
		let beside = head.querySelector<HTMLElement>('[data-beside]');
		if (!beside) {
			beside = document.createElement('button');
			beside.setAttribute('type', 'button');
			beside.className = 'btn btn-ghost btn-sm';
			beside.dataset.beside = '';
			head.append(beside);
		}
		const kind = item.type === 'mermaid' && item.name !== i18n.t('art.mermaidName') ? i18n.t('art.mermaidName') : i18n.t(`art.${item.type}`);
		const text = i18n.t(item.open ? 'art.shown' : 'art.open');
		head.dir = document.documentElement.dir || 'ltr';
		what.children[0]!.innerHTML = svgIcon(icons[ARTIFACT_ICONS[item.type]]);
		what.children[1]!.textContent = item.name;
		what.children[2]!.textContent = item.count > 1 ? `${kind} · ${i18n.t('art.versionOf', { number: item.version + 1, count: item.count })}` : kind;
		beside.innerHTML = svgIcon(icons.columns);
		beside.append(text);
		beside.setAttribute('aria-label', `${text}: ${item.name}`);
		beside.setAttribute('aria-pressed', String(item.open));
		block.dataset.made = item.open ? 'open' : '';
		block.querySelector('.diagram-art')?.setAttribute('aria-label', item.name);
	}

	function readScroll(pre: HTMLElement) {
		const block = pre.parentElement;
		if (block?.dataset.folded !== 'true') return;
		const state = scrolling.get(block);
		const top = pre.scrollTop;
		if (!state || top === state.top) return;
		state.follow = top > state.top && pre.scrollHeight - top - pre.clientHeight <= 2;
		state.top = top;
	}

	function stopFollowing(pre: Element | null) {
		if (!(pre instanceof HTMLPreElement) || pre.scrollTop <= 0 || pre.parentElement?.dataset.folded !== 'true') return;
		const state = scrolling.get(pre.parentElement);
		if (state) state.follow = false;
	}

	function scrollOf(block: HTMLElement) {
		let state = scrolling.get(block);
		if (!state) {
			state = { follow: true, top: 0 };
			scrolling.set(block, state);
			setFold(block, fold);
		}
		return state;
	}

	function place(block: HTMLElement, follow = false) {
		const pre = block.querySelector('pre');
		if (!pre) return;
		const state = scrollOf(block);
		if (!pre.clientHeight) return;
		block.dataset.long = String(pre.scrollHeight > CODE_MAX + 2);
		if (follow && state.follow && block.dataset.folded === 'true' && block.dataset.long === 'true') {
			pre.scrollTop = pre.scrollHeight;
			state.top = pre.scrollTop;
		}
	}

	function setFold(block: HTMLElement, folded: boolean) {
		block.dataset.folded = String(folded);
		const button = block.querySelector<HTMLButtonElement>('[data-fold]');
		if (!button) return;
		const label = i18n.t(folded ? 'chat.codeUnfold' : 'chat.codeFold');
		button.setAttribute('aria-expanded', String(!folded));
		button.setAttribute('aria-label', label);
		button.dataset.tip = label;
		const icon = button.querySelector('svg');
		if (icon) icon.innerHTML = icons[folded ? 'expandVertical' : 'collapseVertical'];
	}

	$effect(() => {
		const element = root;
		if (!element) return;
		let width = -1;
		const observer = new ResizeObserver(([entry]) => {
			if (!entry || entry.contentRect.width === width) return;
			width = entry.contentRect.width;
			element.querySelectorAll<HTMLElement>('.codeblock').forEach((block) => place(block));
		});
		observer.observe(element);
		const scrolled = (event: Event) => {
			const pre = event.target;
			if (pre instanceof HTMLPreElement) readScroll(pre);
		};
		const wheel = (event: WheelEvent) => {
			if (event.deltaY < 0 && !event.ctrlKey && event.target instanceof Element) stopFollowing(event.target.closest('pre'));
		};
		const keydown = (event: KeyboardEvent) => {
			const pre = event.target;
			if (event.ctrlKey || event.altKey || event.metaKey || !(pre instanceof HTMLPreElement)) return;
			if (['ArrowUp', 'PageUp', 'Home'].includes(event.code) || (event.code === 'Space' && event.shiftKey)) stopFollowing(pre);
			if (event.code !== 'End' || event.shiftKey || pre.parentElement?.dataset.folded !== 'true' || pre.scrollHeight <= pre.clientHeight) return;
			const state = scrolling.get(pre.parentElement);
			if (!state) return;
			// End must reach the latest line even if more lines arrive before a smooth scroll would finish.
			event.preventDefault();
			pre.scrollTop = pre.scrollHeight;
			state.top = pre.scrollTop;
			state.follow = true;
		};
		element.addEventListener('scroll', scrolled, true);
		element.addEventListener('wheel', wheel, { capture: true, passive: true });
		element.addEventListener('keydown', keydown, true);
		return () => {
			observer.disconnect();
			element.removeEventListener('scroll', scrolled, true);
			element.removeEventListener('wheel', wheel, true);
			element.removeEventListener('keydown', keydown, true);
			removeFrames(element);
		};
	});

	const theme = () => (scope.theme === 'dark' ? 'dark' : 'default');

	function resetDiagram(block: HTMLElement, source: string) {
		diagramJobs.delete(block);
		diagramSources.set(block, source);
		delete block.dataset.drawn;
		delete block.dataset.diagnosis;
		const wait = document.createElement('p');
		wait.className = 'diagram-wait';
		wait.textContent = i18n.t('chat.diagramWait');
		const pre = document.createElement('pre');
		pre.textContent = source;
		block.replaceChildren(wait, pre);
		drawHead(block);
	}

	function diagramButton(label: string, action: 'zoom' | 'retryDiagram' | 'copy') {
		const button = document.createElement('button');
		button.type = 'button';
		button.className = 'btn btn-ghost btn-sm';
		button.dataset[action] = '';
		const icon = { copy: icons.copy, retryDiagram: icons.refresh, zoom: null }[action];
		if (icon) {
			button.setAttribute('aria-label', label);
			button.dataset.tip = label;
			button.innerHTML = svgIcon(icon);
		} else {
			button.textContent = label;
		}
		return button;
	}

	function showDiagramIssue(block: HTMLElement, issue: 'incomplete' | 'load' | 'syntax' | 'render' | 'filter', line: number | undefined = undefined) {
		const keys = { incomplete: 'chat.diagramIncomplete', load: 'chat.diagramLoadFailed', syntax: 'chat.diagramSyntax', render: 'chat.diagramRenderFailed', filter: 'chat.diagramFilterFailed' } as const;
		block.dataset.diagnosis = issue;
		const note = block.querySelector('.diagram-wait') ?? document.createElement('p');
		note.className = 'muted diagram-failed';
		note.textContent = line ? `${i18n.t(keys[issue])} ${i18n.t('chat.diagramLine', { line })}` : i18n.t(keys[issue]);
		const head = document.createElement('div');
		head.className = 'diagram-head';
		const actions = document.createElement('div');
		actions.className = 'diagram-actions';
		actions.append(diagramButton(i18n.t('chat.copy'), 'copy'));
		if (issue !== 'incomplete') actions.append(diagramButton(i18n.t('chat.diagramRetry'), 'retryDiagram'));
		head.append(note, actions);
		block.prepend(head);
		block.querySelector(':scope > .codeblock-head')?.remove();
		drawHead(block);
	}

	async function drawDiagram(block: HTMLElement) {
		const source = diagramSources.get(block) ?? codeOf(block);
		const look = theme();
		const job = Symbol();
		diagramJobs.set(block, job);
		diagramSources.set(block, source);
		block.dataset.drawn = look;
		const font = getComputedStyle(block).fontFamily;
		const known = diagramNow(source, look, font);
		const result = known ?? (await diagramOf(source, look, font));
		if (!block.isConnected || diagramJobs.get(block) !== job) return;
		if (!('svg' in result)) {
			showDiagramIssue(block, result.stage, result.line);
			return;
		}
		const art = document.createElement('div');
		art.className = 'diagram-art';
		art.setAttribute('role', 'img');
		art.setAttribute('aria-label', i18n.t('chat.diagram'));
		art.innerHTML = result.svg;
		const zoom = diagramButton(i18n.t('chat.diagramZoom'), 'zoom');
		zoom.classList.add('diagram-zoom');
		const move = known ? undefined : stretch(block);
		block.replaceChildren(art, zoom);
		drawHead(block);
		move?.();
	}

	$effect(() => {
		const look = theme();
		untrack(() => {
			for (const block of root?.querySelectorAll<HTMLElement>('.mermaid-block[data-drawn]') ?? []) {
				if (block.dataset.drawn === look) continue;
				resetDiagram(block, diagramSources.get(block) ?? '');
				void drawDiagram(block);
			}
		});
	});

	const codeOf = (block: Element) => (block.querySelector('pre')?.textContent ?? '').replace(/\r?\n$/, '');

	function setUpPage(block: HTMLElement) {
		block.dataset.ready = '';
		// A closed HTML or SVG block shows its page in place of the code, until the reader chooses the code (8.3.3).
		show(block, block.dataset.chosen === 'code' ? 'code' : 'page');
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
				// The first time, the frame grows to the height of its page.
				const move = pageHeights.has(code) ? undefined : stretch(block);
				pageHeights.delete(code);
				pageHeights.set(code, value);
				if (pageHeights.size > PAGES_KEPT) pageHeights.delete(pageHeights.keys().next().value!);
				frame.style.height = `${value}px`;
				move?.();
			},
			onBlocked: () => offerNetwork(block, box, code)
		});
		frame.style.height = `${pageHeights.get(code) ?? 160}px`;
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
			const button = target.closest<HTMLElement>('[data-copy], [data-view], [data-enlarge], [data-fold], [data-allow-net], [data-zoom], [data-retry-diagram], [data-beside]');
			if (!button) return;
			if ('zoom' in button.dataset) {
				const holder = button.closest<HTMLElement>('.mermaid-block');
				const svg = holder?.querySelector('.diagram-art svg')?.outerHTML;
				if (holder && svg) chat.viewer = { kind: 'diagram', svg, title: madeItems.get(holder)?.name };
				return;
			}
			const block = button.closest<HTMLElement>(CODE);
			if (!block) return;
			const item = madeItems.get(block);
			if ('beside' in button.dataset) {
				if (item) onBeside?.(item);
				return;
			}
			const code = diagramSources.get(block) ?? codeOf(block);
			if ('retryDiagram' in button.dataset) {
				resetDiagram(block, code);
				void drawDiagram(block);
				return;
			}
			if ('view' in button.dataset) {
				const view = (button as HTMLButtonElement).value === 'preview' ? 'page' : 'code';
				block.dataset.chosen = view;
				show(block, view);
				if (view === 'code') place(block);
				return;
			}
			if ('fold' in button.dataset) {
				setFold(block, block.dataset.folded !== 'true');
				place(block);
				const state = scrolling.get(block);
				if (state) state.top = block.querySelector('pre')?.scrollTop ?? 0;
				return;
			}
			if ('enlarge' in button.dataset) {
				chat.viewer = { kind: 'html', code: (item?.type ?? block.dataset.page) === 'svg' ? drawingPage(code, true) : code, online: online.has(code), title: item?.name };
				return;
			}
			if ('allowNet' in button.dataset) {
				allowNetwork(block);
				return;
			}
			navigator.clipboard
				.writeText(code)
				.then(() => {
					toast.say(i18n.t('chat.codeCopied'));
					showCopied(button);
				})
				.catch(() => toast.show(i18n.t('chat.copyFailed'), { tone: 'error' }));
		};
		element.addEventListener('click', click);
		return () => element.removeEventListener('click', click);
	});
</script>

<!-- The nodes inside come from the rendered and cleaned Markdown (see draw). -->
<div class="md" style:--code-max="{CODE_MAX}px" bind:this={root}></div>

<style>
	.md :global(p) { margin: 0 0 10px; }
	.md :global(.literal-html) { white-space: pre-wrap; overflow-wrap: anywhere; }
	.md :global(p:last-child) { margin-bottom: 0; }
	.md :global(ul), .md :global(ol) { margin: 0 0 10px; padding-inline-start: 22px; }
	.md :global(li) { margin-bottom: 4px; }
	.md :global(h1), .md :global(h2), .md :global(h3), .md :global(h4) { font-family: var(--font-display); line-height: 1.35; margin: 16px 0 8px; }
	.md :global(h1) { font-size: 1.35em; }
	.md :global(h2) { font-size: 1.2em; }
	.md :global(h3), .md :global(h4) { font-size: 1.05em; }
	/* --ink: the color of its new letters, while they are written (base.css). */
	.md :global(a) { color: var(--accent); --ink: var(--accent); }
	.md :global(blockquote) { margin: 0 0 10px; padding-inline-start: 14px; border-inline-start: 3px solid var(--border); color: var(--text-2); --ink: var(--text-2); }
	.md :global(hr) { border: 0; border-top: 1px solid var(--border); margin: 14px 0; }
	.md :global(table) { border-collapse: collapse; margin: 0 0 12px; font-size: .92em; display: block; overflow-x: auto; max-width: 100%; }
	/* A number or an English name has a direction of its own, and still stands at the start of its column in the table. */
	.md :global(th), .md :global(td) { border: 1px solid var(--border); padding: 6px 10px; text-align: -webkit-match-parent; }
	.md :global(th) { background: var(--layer); font-weight: 600; }
	.md :global(:not(pre) > code) { font: .875em var(--font-mono); background: var(--surface-2); padding: 1px 6px; border-radius: var(--r-s); direction: ltr; unicode-bidi: isolate; }
	.md :global(.codeblock) { direction: ltr; border: 1px solid transparent; border-radius: var(--r-s); overflow: hidden; margin: 4px 0 12px; background: var(--inner); }
	.md :global(.codeblock-head) { display: flex; align-items: center; gap: 4px; padding-block: 6px 0; padding-inline: 14px 6px; font-size: 12px; color: var(--text-2); background: transparent; }
	.md :global(.codeblock-head span) { margin-inline-end: auto; }
	.md :global(.codeblock pre) { margin: 0; padding: 6px 14px 12px; font: 13px/1.65 var(--font-mono); overflow: auto; }
	.md :global(.codeblock[data-folded="true"] pre) { max-height: var(--code-max); overflow-anchor: none; }
	.md :global(.codeblock:not([data-long="true"]) [data-fold]), .md :global(.codeblock[data-view="page"] [data-fold]) { display: none; }
	.md :global(.codeblock pre:focus-visible) { outline-offset: -2px; }
	/* A page, a drawing or a diagram: its name and its version, its buttons, and how it looks, in one frame. */
	.md :global([data-made]) { padding: 0; transition: border-color var(--m-fast) var(--ease); }
	.md :global([data-made="open"]) { border-color: var(--accent); }
	.md :global([data-made] > .codeblock-head) { flex-wrap: wrap; padding: 6px 8px; }
	.md :global([data-made] > .codeblock-head > span) { margin: 0; }
	.md :global([data-made] > .codeblock-head > span:not(.view-toggle)) { display: none; }
	.md :global([data-made] > .codeblock-head > .btn:not([data-beside])) { width: var(--h-s); padding-inline: 0; }
	.md :global(.made) { flex: 1 1 200px; display: flex; align-items: center; gap: 8px; min-width: 0; text-align: start; }
	.md :global(.made-tile) { width: 28px; height: 28px; border-radius: var(--r-s); display: grid; place-items: center; flex: none; background: var(--inner); border: 1px solid transparent; color: var(--accent); }
	.md :global(.made-tile svg.i) { width: 15px; height: 15px; }
	.md :global(.made-name) { min-width: 0; font-size: 14px; font-weight: 600; color: var(--text); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
	.md :global(.made-sub) { flex: none; font-size: 12px; color: var(--text-2); }
	.md :global([data-made] > .diagram-art) { padding: 12px; overflow: auto; }
	.md :global([data-made] > .diagram-head), .md :global([data-made] > .diagram-wait) { margin: 0; padding: 10px 12px; }
	.md :global(.mermaid-block[data-made] > pre) { padding: 0 12px 12px; }
	.md :global(.mermaid-block) { position: relative; margin-block: 4px 12px; margin-inline: 0; padding: 12px; border: 1px solid transparent; border-radius: var(--r-s); background: var(--inner); overflow: auto; text-align: center; }
	.md :global(.mermaid-block pre) { margin: 0; text-align: start; direction: ltr; font: 13px/1.6 var(--font-mono); white-space: pre-wrap; }
	.md :global(.diagram-art svg) { max-width: 100%; height: auto; }
	.md :global(.diagram-zoom) { position: absolute; top: 6px; inset-inline-end: 6px; }
	/* In a row of buttons it stands beside them, not over the last one. */
	.md :global(.codeblock-head > .diagram-zoom) { position: relative; inset: auto; }
	.md :global(.diagram-head) { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-block-end: 6px; }
	.md :global(.diagram-actions) { display: flex; flex: none; gap: 4px; }
	.md :global(.diagram-actions .btn) { width: var(--h-s); padding-inline: 0; }
	.md :global(.diagram-failed) { align-self: center; min-width: 0; margin: 0; font-size: 13px; text-align: start; overflow-wrap: anywhere; }
	.md :global(.diagram-wait) { display: flex; align-items: center; gap: 8px; margin-block: 0 8px; margin-inline: 0; font-size: 13px; color: var(--text-2); text-align: start; }
	/* The buttons of a page wait until its block is closed. */
	.md :global(.codeblock[data-page]:not([data-ready]) .view-toggle), .md :global(.codeblock[data-page]:not([data-ready]) [data-enlarge]) { display: none; }
	.md :global(.view-toggle) { display: inline-flex; gap: 2px; padding: 2px; border-radius: var(--r-s); background: var(--trough); }
	.md :global(.view-toggle .btn) { height: 24px; padding-inline: 10px; border-radius: calc(var(--r-s) - 2px); }
	.md :global(.view-toggle .btn[aria-pressed="true"]) { background: var(--seg-on); color: var(--accent); box-shadow: 0 0 0 1px var(--border); }
	.md :global(.page-view) { background: #FFFFFF; }
	.md :global(.page-view iframe) { display: block; width: 100%; border: 0; background: #FFFFFF; }
	.md :global(.page-net) { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 14px; font-size: 13px; color: var(--text); background: var(--layer); border-bottom: 1px solid var(--border); }
	.md :global(.page-allow) { border-color: var(--control-border); background: var(--surface); }
	/* The final answer in a box (\boxed of LaTeX): a clear frame in the accent color, with room around it. */
	.md :global(.katex .fbox) { border-color: var(--accent) !important; border-width: 0.09em !important; border-radius: 0.25em; }
	.md :global(.katex .boxpad) { padding-inline: 0.45em; }
	.md :global(.btn) { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: var(--h-s); padding-inline: 10px; border-radius: var(--r-s); font-size: 13px; font-weight: 500; border: 1px solid transparent; background: transparent; color: var(--text-2); white-space: nowrap; }
	.md :global(.btn svg.i) { width: 16px; height: 16px; }
	.md :global(.btn:hover) { background: var(--fill); color: var(--text); }
	.md :global(.btn[data-beside]) { color: var(--accent); }
	.md :global(.btn[data-beside][aria-pressed="true"]) { background: var(--accent-soft); }
	/* Code colors of highlight.js, in the token colors of the prototype. */
	.md :global(.hljs-keyword), .md :global(.hljs-built_in), .md :global(.hljs-title) { color: var(--accent); --ink: var(--accent); }
	.md :global(.hljs-string), .md :global(.hljs-attr), .md :global(.hljs-symbol) { color: var(--brand); --ink: var(--brand); }
	.md :global(.hljs-number), .md :global(.hljs-literal), .md :global(.hljs-type) { color: var(--success); --ink: var(--success); }
	.md :global(.hljs-comment), .md :global(.hljs-quote) { color: var(--text-2); --ink: var(--text-2); font-style: italic; }
	.md :global(.hljs-meta), .md :global(.hljs-params) { color: var(--warning); --ink: var(--warning); }
</style>
