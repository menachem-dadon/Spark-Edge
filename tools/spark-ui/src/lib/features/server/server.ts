// What the Server screen shows, worked out from the live state. Plain functions, so the tests can check every case.
import type { LibraryModel, ManagerStatus, RequestRow, RequestSource, RequestState } from '$lib/api/types';
import { forChat } from '$lib/features/models/model-info';
import type { MessageKey, Params } from '$lib/i18n';
import '$lib/i18n/messages/he-activity';

type Translate = (key: MessageKey, params?: Params) => string;

export type ServerView = 'offline' | 'ready' | 'starting' | 'restarting' | 'recovering' | 'draining' | 'safe' | 'stopped' | 'exited';

export function serverView(online: boolean, status: ManagerStatus | null, restarting: boolean): ServerView {
	if (!online || !status) return restarting ? 'restarting' : 'offline';
	if (status.phase === 'ready' || status.phase === 'draining') return status.phase;
	if (status.phase === 'safe_mode') return 'safe';
	if (status.phase === 'backoff' || (status.phase === 'starting' && (status.crash_count ?? 0) > 0)) return 'recovering';
	return restarting ? 'restarting' : status.phase;
}

// "3 hours and 12 minutes", "2 days and 5 hours", or empty in the first minute.
export function uptime(ms: number, t: Translate): string {
	const minutes = Math.floor(ms / 60000);
	if (minutes < 1) return '';
	const days = Math.floor(minutes / 1440);
	const hours = Math.floor((minutes % 1440) / 60);
	const rest = minutes % 60;
	const parts = days > 0 ? [t('server.days', { count: days }), hours ? t('server.hours', { count: hours }) : ''] : [hours ? t('server.hours', { count: hours }) : '', rest ? t('server.minutes', { count: rest }) : ''];
	const [first = '', second] = parts.filter(Boolean);
	return second ? t('server.timeBoth', { first, second }) : first;
}

// The engine id is empty for the one that comes with Spark Edge, else such as "cuda-1a2b...": its kind is the first part.
export const engineName = (id: string): string => (id.split('-')[0] || 'cpu').toUpperCase();

export interface Address {
	id: 'openai' | 'anthropic' | 'responses' | 'models';
	url: string;
}

export function addresses(port: number): Address[] {
	const base = `http://127.0.0.1:${port}`;
	return [
		{ id: 'openai', url: `${base}/v1` },
		{ id: 'anthropic', url: base },
		{ id: 'responses', url: `${base}/v1/responses` },
		{ id: 'models', url: `${base}/v1/models` }
	];
}

export type SampleLanguage = 'curl' | 'python' | 'javascript';
// c: a command, f: a keyword or an option, n: a text. Empty: plain.
export type SampleToken = [kind: '' | 'c' | 'f' | 'n', text: string];

// The code samples, as tokens for the colors. With access keys, every sample sends one.
export function codeSample(language: SampleLanguage, base: string, model: string, hello: string, key: string): SampleToken[] {
	const quoted = (text: string) => JSON.stringify(text);
	if (language === 'curl') {
		const body = `{"model": ${quoted(model)}, "stream": true,\n       "messages": [{"role": "user", "content": ${quoted(hello)}}]}`;
		return [
			['c', 'curl'],
			['', ` ${base}/chat/completions \\\n  `],
			['f', '-H'],
			['', ' "Content-Type: application/json" \\\n  '],
			...(key ? ([['f', '-H'], ['', ` "Authorization: Bearer ${key}" \\\n  `]] as SampleToken[]) : []),
			['f', '-d'],
			// A quote mark in the name would end the text of the shell.
			['', ` '${body.replaceAll("'", "'\\''")}'`]
		];
	}
	if (language === 'python') {
		return [
			['f', 'from'],
			['', ' openai '],
			['f', 'import'],
			['', ' OpenAI\n\nclient = OpenAI(base_url='],
			['n', quoted(base)],
			['', ', api_key='],
			['n', quoted(key || 'local')],
			['', ')\nreply = client.chat.completions.create(\n    model='],
			['n', quoted(model)],
			['', ',\n    messages=[{'],
			['n', '"role"'],
			['', ': '],
			['n', '"user"'],
			['', ', '],
			['n', '"content"'],
			['', ': '],
			['n', quoted(hello)],
			['', '}],\n)\n'],
			['c', 'print'],
			['', '(reply.choices[0].message.content)']
		];
	}
	return [
		['f', 'const'],
		['', ' res = '],
		['f', 'await'],
		['', ' '],
		['c', 'fetch'],
		['', '('],
		['n', quoted(`${base}/chat/completions`)],
		['', ', {\n  method: '],
		['n', '"POST"'],
		['', ',\n  headers: { '],
		['n', '"Content-Type"'],
		['', ': '],
		['n', '"application/json"'],
		...(key ? ([['', ', '], ['n', '"Authorization"'], ['', ': '], ['n', quoted(`Bearer ${key}`)]] as SampleToken[]) : []),
		['', ' },\n  body: JSON.stringify({ model: '],
		['n', quoted(model)],
		['', ',\n    messages: [{ role: '],
		['n', '"user"'],
		['', ', content: '],
		['n', quoted(hello)],
		['', ' }] }),\n});\n'],
		['c', 'console'],
		['', '.log(('],
		['f', 'await'],
		['', ' res.json()).choices[0].message.content);']
	];
}

// Models that can do the background work: the small ones first, as they answer fast.
export function helperModels(models: readonly LibraryModel[]): LibraryModel[] {
	return models.filter((model) => model.available && !model.missing && forChat(model)).sort((a, b) => a.size_bytes - b.size_bytes);
}

const kinds: Record<RequestSource['kind'], MessageKey | ''> = { chat: 'requests.fromChat', helper: 'requests.fromHelper', prepare: 'requests.fromPrepare', agent: '', api: 'requests.fromOther' };

export function sourceName(source: RequestSource, t: Translate): string {
	const name = source.name || t(kinds[source.kind] || 'requests.fromOther');
	return source.network ? t('requests.fromNetwork', { name }) : name;
}

const states: Record<RequestState, MessageKey> = {
	queued: 'requests.queued',
	loading: 'requests.loading',
	reading: 'requests.reading',
	writing: 'requests.writing',
	done: 'requests.done',
	stopped: 'requests.stopped',
	error: 'requests.error'
};

export const stateKey = (state: RequestState): MessageKey => states[state];

export interface Client {
	source: RequestSource;
	name: string;
	request?: RequestRow;
}

// Who is connected: the programs with a running request first.
export function clients(live: { active: RequestRow[]; connected: { source: RequestSource; request: number | null; last_ms: number }[] } | null, t: Translate): Client[] {
	return (live?.connected ?? [])
		.map((item) => ({ source: item.source, name: sourceName(item.source, t), request: live?.active.find((row) => row.id === item.request), last: item.last_ms }))
		.sort((a, b) => Number(Boolean(b.request)) - Number(Boolean(a.request)) || b.last - a.last);
}
