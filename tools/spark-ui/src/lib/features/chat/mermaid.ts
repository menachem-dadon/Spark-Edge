type Library = { mermaid: typeof import('mermaid').default; purifier: typeof import('dompurify').default };
type Theme = 'dark' | 'default';
type Stage = 'load' | 'syntax' | 'render' | 'filter';
type Diagram = { svg: string; id: string } | { stage: Stage; line?: number };

let library: Promise<Library> | undefined;
let queue: Promise<unknown> = Promise.resolve();
let serial = 0;
const pending = new Map<string, Promise<Diagram>>();
const cache = new Map<string, Extract<Diagram, { svg: string }>>();
const CACHE_SIZE = 32;

function errorLine(error: unknown): number | undefined {
	if (!error || typeof error !== 'object') return;
	const hash = 'hash' in error ? error.hash as { loc?: { first_line?: unknown } } : undefined;
	const line = hash?.loc?.first_line;
	if (typeof line === 'number' && line > 0) return line;
	const message = 'message' in error ? String(error.message) : String(error);
	const match = /(?:parse error on|at) line (\d+)/i.exec(message);
	return match ? Number(match[1]) : undefined;
}

async function render(source: string, theme: Theme, fontFamily: string): Promise<Diagram> {
	let stage: Stage = 'load';
	let surface: HTMLDivElement | undefined;
	try {
		library ??= Promise.all([import('mermaid'), import('dompurify')]).then(([diagrams, cleaning]) => ({ mermaid: diagrams.default, purifier: cleaning.default })).catch((error) => {
			library = undefined;
			throw error;
		});
		const { mermaid, purifier } = await library;
		mermaid.initialize({
			startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme, htmlLabels: false, fontFamily,
			secure: [...(mermaid.mermaidAPI.defaultConfig.secure ?? []), 'htmlLabels']
		});
		stage = 'syntax';
		await mermaid.parse(source);
		stage = 'render';
		await document.fonts.ready;
		// A collapsed reasoning panel has no layout. Measure in an independent surface.
		surface = document.createElement('div');
		surface.setAttribute('aria-hidden', 'true');
		surface.style.cssText = 'position:fixed;top:0;left:-100vw;width:100vw;visibility:hidden;pointer-events:none';
		document.body.append(surface);
		const id = `spark-diagram-${++serial}`;
		const { svg } = await mermaid.render(id, source, surface);
		stage = 'filter';
		const sanitized = purifier.sanitize(svg, { RETURN_DOM_FRAGMENT: true, USE_PROFILES: { svg: true, svgFilters: true, html: true }, ADD_TAGS: ['foreignObject'] });
		const diagram = sanitized.querySelector('svg');
		if (!diagram?.childElementCount) return { stage };
		// A title inside a drawing is a tooltip of Windows. The frame around the diagram has the name.
		for (const title of diagram.querySelectorAll('title')) title.remove();
		const width = diagram.getAttribute('viewBox')?.trim().split(/\s+/).map(Number)[2];
		return width !== undefined && width <= 0 ? { stage: 'render' } : { svg: diagram.outerHTML, id };
	} catch (error) {
		return { stage, line: stage === 'syntax' ? errorLine(error) : undefined };
	} finally {
		surface?.remove();
	}
}

const keyOf = (source: string, theme: Theme, font: string) => `${theme}\n${font}\n${source}`;

// A diagram that was drawn before, without a wait.
export function diagramNow(source: string, theme: Theme, font: string): { svg: string } | undefined {
	const key = keyOf(source, theme, font);
	const known = cache.get(key);
	if (!known) return undefined;
	cache.delete(key);
	cache.set(key, known);
	return { svg: ownIds(known) };
}

// Two copies of a diagram on one page need IDs of their own.
const ownIds = ({ svg, id }: Extract<Diagram, { svg: string }>) => svg.replaceAll(id, `spark-diagram-view-${++serial}`);

export async function diagramOf(source: string, theme: Theme, font: string): Promise<{ svg: string } | Exclude<Diagram, { svg: string }>> {
	const known = diagramNow(source, theme, font);
	if (known) return known;
	const key = keyOf(source, theme, font);
	let job = pending.get(key);
	if (!job) {
		job = queue.then(() => render(source, theme, font)).then((diagram) => {
			pending.delete(key);
			if ('svg' in diagram) {
				cache.set(key, diagram);
				if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
			}
			return diagram;
		});
		pending.set(key, job);
		queue = job;
	}
	const result = await job;
	return 'svg' in result ? { svg: ownIds(result) } : result;
}
