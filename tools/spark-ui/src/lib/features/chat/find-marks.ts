// Marks the words of the search in the drawn messages with the CSS Custom Highlight API: the text on the screen does not
// change, so copying, selecting and the drawing of an answer work as usual.
import { matchesIn } from './search';

const ALL = 'spark-find';
const NOW = 'spark-find-now';
// Words of different blocks never make one match.
const BLOCK = 'p, li, td, th, pre, h1, h2, h3, h4, h5, h6, blockquote, dt, dd, div';
// The head of a code block and hidden text are not the text of the message.
const SKIP = '.codeblock-head, [hidden], [aria-hidden="true"], .katex-mathml, style, script';

// The texts of an element, joined in each block.
function blocksOf(root: Element): Text[][] {
	const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) => (node instanceof Element ? (node.matches(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT));
	const result: Text[][] = [];
	let block: Element | null | undefined;
	while (walker.nextNode()) {
		const node = walker.currentNode as Text;
		const own = node.parentElement?.closest(BLOCK);
		if (own !== block || !result.length) result.push([]);
		block = own;
		result.at(-1)?.push(node);
	}
	return result;
}

function rangesIn(nodes: readonly Text[], query: string): Range[] {
	const starts: number[] = [];
	let text = '';
	for (const node of nodes) {
		starts.push(text.length);
		text += node.data;
	}
	const place = (at: number, end: boolean) => {
		// The end of a match stays in the node of its last letter.
		const index = starts.findLastIndex((start) => (end ? start < at : start <= at));
		return { node: nodes[index]!, offset: at - starts[index]! };
	};
	return matchesIn(text, query).map(({ at, length }) => {
		const range = document.createRange();
		const from = place(at, false);
		const to = place(at + length, true);
		range.setStart(from.node, from.offset);
		range.setEnd(to.node, to.offset);
		return range;
	});
}

// Marks every match under the root, and stronger the ones of the message that shows now. Returns the first one of it.
export function markMatches(root: Element, query: string, message: string): Range | null {
	const all: Range[] = [];
	const now: Range[] = [];
	for (const part of root.querySelectorAll<HTMLElement>('[data-part]')) {
		if (part.closest('[hidden]')) continue;
		const ranges = blocksOf(part).flatMap((nodes) => rangesIn(nodes, query));
		(part.dataset.part === message ? now : all).push(...ranges);
	}
	if (typeof CSS !== 'undefined' && 'highlights' in CSS) {
		CSS.highlights.set(ALL, new Highlight(...all));
		CSS.highlights.set(NOW, new Highlight(...now));
	}
	return now[0] ?? null;
}

export function clearMarks(): void {
	if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
	CSS.highlights.delete(ALL);
	CSS.highlights.delete(NOW);
}

// Scrolls the list, and every box with its own scroll inside it, until the place shows. Returns whether something moved.
export function bringIntoView(target: Range | Element, list: HTMLElement): boolean {
	let moved = false;
	let node = target instanceof Range ? target.startContainer.parentElement : target.parentElement;
	for (; node; node = node.parentElement) {
		const style = getComputedStyle(node);
		const place = target.getBoundingClientRect();
		const view = node.getBoundingClientRect();
		const top = node.scrollTop;
		const start = node.scrollLeft;
		if (node.scrollHeight > node.clientHeight + 1 && /auto|scroll/.test(style.overflowY) && (place.top < view.top + 8 || place.bottom > view.bottom - 8)) {
			// A match goes to the upper third of the view. A whole message starts at its top.
			node.scrollTo({ top: top + place.top - view.top - (target instanceof Range ? view.height / 3 : 16), behavior: 'instant' });
		}
		if (node.scrollWidth > node.clientWidth + 1 && /auto|scroll/.test(style.overflowX) && target instanceof Range && (place.left < view.left || place.right > view.right)) {
			node.scrollTo({ left: start + place.left - view.left - view.width / 3, behavior: 'instant' });
		}
		moved ||= Math.abs(node.scrollTop - top) > 1 || Math.abs(node.scrollLeft - start) > 1;
		if (node === list) break;
	}
	return moved;
}
