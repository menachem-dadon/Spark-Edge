import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { heActivity } from '$lib/i18n/messages/he-activity';
import { heAgents } from '$lib/i18n/messages/he-agents';
import { heDiscover } from '$lib/i18n/messages/he-discover';
import { heHelp } from '$lib/i18n/messages/he-help';

// Some Hebrew texts are not in the start of the app: a file of texts adds itself when a screen imports it. A screen that shows
// such a text without that import would show the name of the text instead, and only when it is the first screen that opens.
const late: Record<string, object> = { 'he-activity.ts': heActivity, 'he-agents.ts': heAgents, 'he-discover.ts': heDiscover, 'he-help.ts': heHelp };
const source = resolve(__dirname, '../../src');

// Every file is read once, though many screens load it.
interface Read {
	now: string[];
	later: string[];
	keys: string[];
	starts: RegExp[];
}
const files = new Map<string, Read>();
function read(file: string): Read {
	const known = files.get(file);
	if (known) return known;
	const text = readFileSync(file, 'utf8');
	const all = (pattern: RegExp) => [...new Set([...text.matchAll(pattern)].map((match) => match[1]!))];
	const targets = (names: string[]) => names.map((name) => fileOf(file, name)).filter((name) => name !== undefined);
	const result: Read = {
		// Imports of types only load nothing.
		now: targets(all(/^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'([^']+)'/gm)),
		later: targets(all(/import\('([^']+)'\)/g)),
		// A whole key, or the start of one that the code completes: `agents.state.${state}`.
		keys: all(/'([a-zA-Z]+\.[\w.-]+)'/g),
		// The id of a command is not a text.
		starts: all(/(?<!\bid: )`([a-zA-Z]+\.[\w.-]*\$\{[^`]*)`/g).map((text) => new RegExp(`^${text.replace(/\$\{[^}]*\}/g, '*').replaceAll('.', '\\.').replaceAll('*', '.+')}$`))
	};
	files.set(file, result);
	return result;
}

function fileOf(from: string, name: string): string | undefined {
	const base = name.startsWith('$lib') ? join(source, 'lib', name.slice(4)) : name.startsWith('.') ? resolve(dirname(from), name) : undefined;
	if (!base) return undefined;
	return [base, `${base}.ts`, join(base, 'index.ts')].find((file) => /\.(ts|svelte)$/.test(file) && existsSync(file));
}

// Everything that a file loads, with or without what it loads later.
function loadedBy(entry: string, later: boolean): Set<string> {
	const found = new Set<string>();
	const next = [entry];
	for (let file = next.pop(); file; file = next.pop()) {
		if (found.has(file)) continue;
		found.add(file);
		next.push(...read(file).now, ...(later ? read(file).later : []));
	}
	return found;
}

const uses = (file: string, texts: object) => read(file).keys.some((key) => Object.hasOwn(texts, key)) || read(file).starts.some((start) => Object.keys(texts).some((key) => start.test(key)));
// The kinds of models only name their texts, and the library, which has the import, shows them.
const isText = (file: string) => /[\\/]i18n[\\/]|[\\/]models[\\/]kinds\.ts$/.test(file);
const routes = readdirSync(join(source, 'routes'), { recursive: true, encoding: 'utf8' }).filter((file) => /\.(svelte|ts)$/.test(file)).map((file) => join(source, 'routes', file));

describe('Hebrew texts that come with their screen', () => {
	it('are imported by every screen that shows one of them', () => {
		expect(routes.length).toBeGreaterThan(10);
		for (const route of routes) {
			const loaded = [...loadedBy(route, true)].filter((file) => !isText(file));
			const imported = [...loadedBy(route, false)].map((file) => file.split(/[\\/]/).pop());
			for (const [name, texts] of Object.entries(late)) {
				// A part that loads later and brings the texts with it shows them too.
				const users = loaded.filter((file) => uses(file, texts) && ![...loadedBy(file, false)].some((part) => part.endsWith(name)));
				if (users.length > 0) expect(imported, `${route} shows a text of ${name}: ${users.join(', ')}`).toContain(name);
			}
		}
	});

	it('are not in the start of the app', () => {
		for (const start of ['+layout.svelte', '+layout.ts', 'chat/+layout.svelte']) {
			const imported = [...loadedBy(join(source, 'routes', start), false)].map((file) => file.split(/[\\/]/).pop());
			expect(imported.length, start).toBeGreaterThan(0);
			for (const name of Object.keys(late)) expect(imported, start).not.toContain(name);
		}
	});
});
