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
		const width = diagram.getAttribute('viewBox')?.trim().split(/\s+/).map(Number)[2];
		return width !== undefined && width <= 0 ? { stage: 'render' } : { svg: diagram.outerHTML, id };
	} catch (error) {
		return { stage, line: stage === 'syntax' ? errorLine(error) : undefined };
	} finally {
		surface?.remove();
	}
}

export async function diagramOf(source: string, theme: Theme, font: string) {
	const key = `${theme}\n${font}\n${source}`;
	let result: Diagram | undefined = cache.get(key);
	if (result && 'svg' in result) {
		cache.delete(key);
		cache.set(key, result);
	} else {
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
		result = await job;
	}
	return 'svg' in result ? { svg: result.svg.replaceAll(result.id, `spark-diagram-view-${++serial}`) } : result;
}
