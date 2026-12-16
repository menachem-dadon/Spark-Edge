// What the one box of "Discover and download" holds: a link to a GGUF file, a model repository (a Hugging Face link or
// owner/name), or words to search for (wave UI-8.4).
export type DiscoverInput = { kind: 'empty' } | { kind: 'file'; url: string; name: string } | { kind: 'repo'; repo: string } | { kind: 'search'; text: string };

const HUB = /^(?:https?:\/\/)?(?:www\.)?(?:huggingface\.co|hf\.co)\/(.+)$/i;
const NAME = /^[A-Za-z0-9][\w.-]*$/;

export function readDiscoverInput(text: string): DiscoverInput {
	const value = text.trim();
	if (!value) return { kind: 'empty' };
	const hub = HUB.exec(value);
	if (hub) {
		const parts = hub[1]!.replace(/[?#].*$/, '').split('/').filter(Boolean);
		// Links to datasets, spaces and other pages are not models.
		if (parts.length >= 2 && NAME.test(parts[0]!) && NAME.test(parts[1]!) && !['datasets', 'spaces', 'docs', 'models'].includes(parts[0]!)) {
			const repo = `${parts[0]}/${parts[1]}`;
			// A file page (blob) and a download link (resolve) download the same file.
			if (parts.length >= 5 && (parts[2] === 'resolve' || parts[2] === 'blob') && /\.gguf$/i.test(parts.at(-1)!)) {
				return { kind: 'file', url: `https://huggingface.co/${repo}/resolve/${parts.slice(3).join('/')}`, name: parts.at(-1)! };
			}
			return { kind: 'repo', repo };
		}
	}
	// Any other link goes to the manager, which says what it accepts.
	if (/^https?:\/\//i.test(value)) return { kind: 'file', url: value, name: value.replace(/[?#].*$/, '').split('/').pop() || value };
	const slash = value.split('/');
	if (slash.length === 2 && NAME.test(slash[0]!) && NAME.test(slash[1]!)) return { kind: 'repo', repo: value };
	return { kind: 'search', text: value };
}
