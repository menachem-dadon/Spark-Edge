// Wave UI-6, the Server screen: the state, the addresses, the code samples and who is connected. Also the shared texts of times.
import { describe, expect, it, vi } from 'vitest';
import type { LibraryModel, ManagerStatus, RequestRow, RequestSource } from '$lib/api/types';
import { restartServer } from '$lib/features/server/restart';
import { addresses, clients, codeSample, engineName, helperModels, serverView, sourceName, uptime, type SampleLanguage } from '$lib/features/server/server';
import { translate, type MessageKey, type Params } from '$lib/i18n';
import { ago, clock, day, daysBetween, moment, stopwatch } from '$lib/time';

const t = (key: MessageKey, params?: Params) => translate('en', key, params);
const he = (key: MessageKey, params?: Params) => translate('he', key, params);
const status = (phase: ManagerStatus['phase']) => ({ phase }) as ManagerStatus;

describe('the state of the server', () => {
	it('says what is true now', () => {
		expect(serverView(true, status('ready'), false)).toBe('ready');
		expect(serverView(true, status('starting'), false)).toBe('starting');
		expect(serverView(true, status('starting'), true)).toBe('restarting');
		expect(serverView(true, status('stopped'), false)).toBe('stopped');
		expect(serverView(true, status('exited'), false)).toBe('exited');
		expect(serverView(false, status('ready'), false)).toBe('offline');
		expect(serverView(true, status('draining'), true)).toBe('draining');
		expect(serverView(true, status('safe_mode'), false)).toBe('safe');
		// After a crash it starts by itself, also when this window did not ask for a restart.
		expect(serverView(true, status('backoff'), false)).toBe('recovering');
		expect(serverView(true, { ...status('starting'), crash_count: 1 }, false)).toBe('recovering');
		// The manager itself restarts when its port changes.
		expect(serverView(false, null, true)).toBe('restarting');
	});

	it('writes how long it runs in words', () => {
		const minute = 60_000;
		expect(uptime(20_000, t)).toBe('');
		expect(uptime(minute, he)).toBe(he('server.minutes', { count: 1 }));
		expect(uptime(2 * 60 * minute, he)).toBe(he('server.hours', { count: 2 }));
		expect(uptime((3 * 60 + 12) * minute, he)).toBe(he('server.timeBoth', { first: he('server.hours', { count: 3 }), second: he('server.minutes', { count: 12 }) }));
		expect(uptime((2 * 1440 + 5 * 60 + 9) * minute, t)).toBe('2 days and 5 hours');
	});

	it('names the engine by its kind', () => {
		expect(engineName('')).toBe('CPU');
		expect(engineName('cuda-1a2b3c')).toBe('CUDA');
	});
});

describe('the addresses and the samples', () => {
	it('use the port of Spark Edge', () => {
		expect(addresses(18090).map((item) => item.url)).toEqual(['http://127.0.0.1:18090/v1', 'http://127.0.0.1:18090', 'http://127.0.0.1:18090/v1/responses', 'http://127.0.0.1:18090/v1/models']);
	});

	const text = (language: SampleLanguage, key = '', model = 'm', hello = 'Hello') =>
		codeSample(language, 'http://127.0.0.1:7272/v1', model, hello, key)
			.map(([, part]) => part)
			.join('');

	it('are code that runs', () => {
		const curl = text('curl');
		expect(curl).toContain('http://127.0.0.1:7272/v1/chat/completions');
		const body = /-d '([\s\S]*)'$/.exec(curl)?.[1] ?? '';
		expect(JSON.parse(body)).toEqual({ model: 'm', stream: true, messages: [{ role: 'user', content: 'Hello' }] });
		expect(() => new Function(`return async () => {\n${text('javascript')}\n}`)).not.toThrow();
		expect(text('python')).toContain('api_key="local"');
	});

	it('send a key when the server asks for one', () => {
		for (const language of ['curl', 'python', 'javascript'] as const) {
			expect(text(language, 'MY-KEY')).toContain('MY-KEY');
			expect(text(language)).not.toContain('Authorization');
		}
	});

	it('survive a quote in the name of a model', () => {
		expect(text('curl', '', "it's")).toContain("it'\\''s");
		expect(text('python', '', 'a"b')).toContain('"a\\"b"');
	});
});

it('offers helper models from the smallest', () => {
	const model = (id: string, size: number, extra: Partial<LibraryModel> = {}) => ({ id, size_bytes: size, available: true, missing: false, draft_only: false, ...extra }) as LibraryModel;
	expect(helperModels([model('big', 9), model('small', 1), model('draft', 0, { draft_only: true }), model('gone', 2, { missing: true })]).map((item) => item.id)).toEqual(['small', 'big']);
});

describe('who is connected', () => {
	const source = (kind: RequestSource['kind'], name = '', network = false): RequestSource => ({ kind, id: name, name, network });

	it('gives every source a name', () => {
		expect(sourceName(source('chat'), t)).toBe('Chat in Spark Edge');
		expect(sourceName(source('agent', 'Codex CLI'), t)).toBe('Codex CLI');
		expect(sourceName(source('api'), t)).toBe('Another program');
		expect(sourceName(source('api', 'Phone', true), t)).toBe(t('requests.fromNetwork', { name: 'Phone' }));
	});

	it('puts the ones that work first, then the last to visit', () => {
		const row = { id: 4, state: 'writing' } as RequestRow;
		const list = clients({ active: [row], connected: [{ source: source('chat'), request: null, last_ms: 5 }, { source: source('agent', 'Old'), request: null, last_ms: 1 }, { source: source('agent', 'Busy'), request: 4, last_ms: 2 }] }, t);
		expect(list.map((item) => item.name)).toEqual(['Busy', 'Chat in Spark Edge', 'Old']);
		expect(list[0]?.request).toBe(row);
		expect(clients(null, t)).toEqual([]);
	});
});

describe('a restart', () => {
	const answer = (code: number, body: unknown) => vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status: code }));

	it('explains why it did not happen', async () => {
		const taken = answer(409, { error: 'x', code: 'port-in-use' });
		expect(await restartServer(t, 'en', 18090)).toEqual({ text: t('server.portInUse', { port: '18090' }), failed: true, restarted: false });
		taken.mockRestore();
		// The user canceled the wait for the running requests: nothing failed.
		const canceled = answer(409, { error: 'x', code: 'cancelled' });
		expect(await restartServer(t, 'en', 7272)).toEqual({ text: t('server.cancelled'), failed: false, restarted: false });
		expect(JSON.parse(String(canceled.mock.calls[0]?.[1]?.body))).toEqual({ wait_seconds: 30 });
		canceled.mockRestore();
		const stopping = answer(409, { error: 'x', code: 'already-stopping' });
		expect(await restartServer(t, 'en', 7272)).toEqual({ text: t('server.alreadyStopping'), failed: true, restarted: false });
		stopping.mockRestore();
	});

	it('moves the window to a new port after the old one is silent', async () => {
		const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{"ok":true,"manager_port":18099}')).mockRejectedValue(new TypeError('closed'));
		const went = await new Promise<string>((resolve) => void restartServer(t, 'en', 18099, resolve).then((result) => expect(result.restarted).toBe(false)));
		expect(went).toContain(':18099/');
		fetch.mockRestore();
	});
});

describe('times', () => {
	const now = new Date(2026, 11, 14, 12, 0, 0).getTime();
	const hour = 3600_000;

	it('are written as people say them', () => {
		expect(clock('he', new Date(2026, 11, 14, 14, 31, 2).getTime(), true)).toBe('14:31:02');
		expect(moment('he', he, now - hour, now)).toBe(he('time.today', { time: '11:00' }));
		expect(moment('he', he, now - 18 * hour, now)).toBe(he('time.yesterday', { time: '18:00' }));
		expect(moment('en', t, now - 72 * hour, now)).toBe('12/11/2026 12:00');
		expect(day('en', t, now - 72 * hour, now)).toBe('12/11/2026');
		expect(daysBetween(new Date(2026, 11, 13, 23, 59).getTime(), new Date(2026, 11, 14, 0, 1).getTime())).toBe(1);
		expect(ago('en', t, now - 10_000, now)).toBe(t('time.now'));
		expect(ago('en', t, now - 2 * 60_000, now)).toBe('2 minutes ago');
		expect(ago('en', t, now - 3 * hour, now)).toBe('3 hours ago');
		expect([stopwatch(57_000), stopwatch(74_400), stopwatch(3_728_000), stopwatch(-5)]).toEqual(['0:57', '1:14', '1:02:08', '0:00']);
	});
});
