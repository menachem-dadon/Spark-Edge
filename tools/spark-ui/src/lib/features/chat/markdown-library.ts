// The code that turns Markdown into HTML is large, so it does not load at the start. It loads when a conversation is about to
// open or a message is about to be written, and then the messages are drawn before their first picture.
type Library = typeof import('./markdown');

let library: Library | undefined;
let loading: Promise<Library> | undefined;

export const markdownNow = (): Library | undefined => library;

export function loadMarkdown(): Promise<Library> {
	loading ??= import('./markdown').then(
		(loaded) => (library = loaded),
		(reason) => {
			loading = undefined;
			throw reason;
		}
	);
	return loading;
}

// What these texts need to be drawn at once. A part that does not load never holds a conversation back: its messages try again.
export async function readyToDraw(texts: () => Iterable<string>): Promise<void> {
	try {
		await (await loadMarkdown()).loadFor(texts);
	} catch {
		// See above.
	}
}

// Code that runs for the first time is slow: the first message takes many times longer to draw than the next ones. So when the
// pointer reaches a conversation or a message is typed, small texts are read while the window is idle, one at a time.
const SAMPLES = ['A **b** `c` [d](https://e.f).\n\n1. g\n\n- h', '```js\nconst a = 1;\n```', '| a | b |\n| - | - |\n| c | d |'];
let warmed = false;

export async function warmMarkdown(): Promise<void> {
	if (warmed) return;
	warmed = true;
	try {
		const { markdownBlocks } = await loadMarkdown();
		const labels = { copy: '', preview: '', code: '', enlarge: '', diagram: '', diagramWait: '', fold: '' };
		for (const sample of SAMPLES) {
			await new Promise((next) => requestIdleCallback(next));
			markdownBlocks(sample, labels)?.forEach((block) => block.render());
		}
	} catch {
		// The next time tries again.
		warmed = false;
	}
}
