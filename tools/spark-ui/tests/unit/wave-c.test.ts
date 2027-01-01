import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { formatNumber } from '$lib/format';
import { isOldContext, messageMeta, sparkInstructions } from '$lib/features/chat/message-meta';
import { levelOf, readReasoningCapabilities, ReasoningTimer, reasoningMenu, reasoningRequest, reasoningStops, type ReasoningProfile } from '$lib/features/chat/reasoning';
import { translate, type MessageKey, type Params } from '$lib/i18n';
import { buildPreEncode, buildRequest } from '$lib/features/chat/request';
import { chatDefaults } from '$lib/features/chat/settings';
import { timingsOf, turnsOf } from '$lib/features/chat/turns';
import type { ChatMessage } from '$lib/features/chat/types';

const read = async () => '';
const user = (id: string, content: string, spark_meta?: string): ChatMessage => ({ role: 'user', id, content, spark_meta, parent: null, children: [], created_at: 0 });

describe('Wave C request metadata', () => {
	it('keeps old stamps and imported instructions byte stable during a new message or read-ahead', async () => {
		const original = user('u1', 'First', messageMeta(new Date('2026-12-21T23:59:00Z'), true));
		const later = user('u2', 'Second', messageMeta(new Date('2026-12-22T00:01:00Z'), false));
		const imported: ChatMessage = { ...user('s', 'Imported instructions'), role: 'system' };
		const options = { model: 'm', vision: false, sparkContext: sparkInstructions('m', '2025-10', '', 'he-IL') };
		const before = await buildRequest([imported, original], chatDefaults, options, read);
		const after = await buildRequest([imported, original, later], chatDefaults, options, read);
		expect((after.messages as unknown[]).slice(0, 2)).toEqual(before.messages);
		expect(after).toMatchObject({ messages: [
			{ role: 'system', content: expect.stringContaining('Imported instructions') },
			{ role: 'user', content: `First\n${original.spark_meta}` },
			{ role: 'user', content: `Second\n${later.spark_meta}` }
		], chat_template_kwargs: { spark_message_metadata: true } });
		// The read-ahead ends with an empty message, so the templates that drop the thinking of an answer drop it here too.
		const answer: ChatMessage = { ...user('a2', 'Answer'), role: 'assistant' };
		const ahead = await buildPreEncode([imported, original, later, answer], chatDefaults, options, read);
		expect(ahead).toMatchObject({ n_predict: 0, chat_template_kwargs: after.chat_template_kwargs });
		expect(ahead.messages).toEqual([...(after.messages as unknown[]), { role: 'assistant', content: 'Answer' }, { role: 'user', content: '' }]);
		// A summary is a message of the user at the end, and two of them in a row break the template of some models.
		expect((await buildPreEncode([imported, original, later], chatDefaults, options, read)).messages).toEqual(after.messages);
		expect(original.content).toBe('First');
		const helper = await buildRequest([original], chatDefaults, { model: 'm', vision: false }, read);
		expect(helper.messages).toEqual([{ role: 'user', content: 'First' }]);
		expect(helper).not.toHaveProperty('chat_template_kwargs');
	});
});

describe('the time and the instructions of the app', () => {
	it('sends one short line with the time, and tells about the network only when it is off', () => {
		const at = new Date(2026, 11, 22, 18, 7);
		expect(messageMeta(at, true)).toBe('<now>Tue, 22 Dec 2026, 18:07</now>');
		expect(messageMeta(at)).toBe(messageMeta(at, true));
		expect(messageMeta(at, false)).toBe('<now>Tue, 22 Dec 2026, 18:07, offline</now>');
	});

	it('says that the time of the last message counts, and writes the saved text of an older version again', () => {
		const text = sparkInstructions('Gemma 4 E2B', '', '', '');
		expect(text).toContain('answer from the <now> of the last message');
		expect(isOldContext(text)).toBe(false);
		expect(isOldContext('You are Gemma.\n<now> is the current time, hidden from the user. Never mention it.')).toBe(true);
	});

	it('puts the time at the end of a message, also of one from an older version and of one with a picture', async () => {
		const stored = user('u', 'Hi', '<now>Tue, 22 Dec 2026, 18:07</now>\n');
		const options = { model: 'm', vision: true, sparkContext: 'x' };
		const line = '<now>Tue, 22 Dec 2026, 18:07</now>';
		expect((await buildRequest([stored], chatDefaults, options, read)).messages).toEqual([{ role: 'system', content: 'x' }, { role: 'user', content: `Hi\n${line}` }]);
		const picture = { ...stored, extra: [{ type: 'image', name: 'a.png', attachment: 'f1' }] } as ChatMessage;
		const parts = ((await buildRequest([picture], chatDefaults, options, read)).messages as { content: unknown[] }[])[1]?.content;
		expect(parts).toHaveLength(2);
		expect(parts?.at(-1)).toEqual({ type: 'text', text: `Hi\n${line}` });
		const alone = ((await buildRequest([{ ...picture, content: '' }], chatDefaults, options, read)).messages as { content: unknown[] }[])[1]?.content;
		expect(alone?.at(-1)).toEqual({ type: 'text', text: line });
	});

	it('sends the longer block of an older chat as the short line', async () => {
		const at = new Date(2026, 11, 20, 9, 30);
		const old = { ...user('u', 'Hi', '<meta>\nLocal time: Sunday, 20/12/2026, 09:30 GMT+02:00 (Asia/Jerusalem)\nNetwork: online\n</meta>\n'), created_at: at.getTime() };
		const body = await buildRequest([old], chatDefaults, { model: 'm', vision: false, sparkContext: 'x' }, read);
		expect(body.messages).toEqual([{ role: 'system', content: 'x' }, { role: 'user', content: `Hi\n${messageMeta(at)}` }]);
	});

	it('is English and short, and tells the locale only when the user wrote one', () => {
		const text = sparkInstructions('LFM3 1.7B', '', '', '');
		expect(text).toMatch(/^[\x20-\x7e\n]+$/);
		expect(text).not.toContain('locale');
		expect(text).toContain("language of the user's message");
		expect(text.length).toBeLessThan(400);
		expect(sparkInstructions('m', 'June 2025', 'Dana', 'he-IL')).toMatch(/cutoff: June 2025\.[^]*Dana[^]*he-IL/);
	});
});

describe('Wave C reasoning requests', () => {
	const toggle = readReasoningCapabilities({ supports_thinking: true, supports_thinking_toggle: true });
	const native = readReasoningCapabilities({ supports_thinking: true, reasoning_effort_levels: ['none', 'low', 'high', 'xhigh'], reasoning_effort_changes_prefix: true });
	const supported = readReasoningCapabilities({ supports_thinking: true });
	const request = async (reasoning: string, caps = native, profile = {}, previous = {}, time = false) => {
		const settings = { ...chatDefaults, reasoning, reasoningUnit: time ? 'time' as const : 'tokens' as const };
		return buildRequest([user('u', 'Hello')], settings, { model: 'm', vision: false, reasoning: reasoningRequest(settings, caps, profile, previous) }, read);
	};

	it('routes native levels, budget levels, and unsupported models independently', async () => {
		expect(reasoningMenu(native).choices).toEqual(['model', 'off', 'low', 'high', 'xhigh']);
		const nativeBody = await request('xhigh');
		expect(nativeBody).toMatchObject({ reasoning_effort: 'xhigh', reasoning_control: true });
		expect(nativeBody).not.toHaveProperty('thinking_budget_tokens');
		expect(nativeBody).not.toHaveProperty('chat_template_kwargs');
		expect(await request('medium', toggle)).toMatchObject({ thinking_budget_tokens: 2048, chat_template_kwargs: { enable_thinking: true } });
		expect(await request('max', supported)).toMatchObject({ thinking_budget_tokens: -1, chat_template_kwargs: { enable_thinking: true } });
		const unsupported = readReasoningCapabilities({});
		expect(reasoningMenu(unsupported).choices).toEqual([]);
		expect(await request('high', unsupported)).not.toHaveProperty('thinking_budget_tokens');
		// Nobody chose, so the request says our own default.
		expect(await request('model')).toMatchObject({ reasoning_effort: 'high' });
		expect(await request('model', toggle)).toMatchObject({ thinking_budget_tokens: 8192, chat_template_kwargs: { enable_thinking: true } });
	});

	it('gives the slider a point for every level, and says what each one means', () => {
		const t = (key: MessageKey, params?: Params) => translate('en', key, params);
		const budget = reasoningStops(reasoningMenu(toggle), { ...chatDefaults, reasoningMedium: 3000 }, { tokens: { low: 100 } }, t);
		expect(budget.map((stop) => [stop.value, stop.label, stop.hint])).toEqual([
			['off', 'Off', 'Answers at once, without thinking'],
			['low', 'Low', 'Up to 100 tokens'],
			['medium', 'Medium', 'Up to 3,000 tokens'],
			['high', 'High', 'Up to 8,192 tokens'],
			['max', 'Maximum', 'Unlimited']
		]);
		const time = reasoningStops(reasoningMenu(toggle), { ...chatDefaults, reasoningUnit: 'time', reasoningLowSeconds: 45, reasoningMediumSeconds: 120 }, {}, t);
		expect(time.slice(1, 3).map((stop) => stop.hint)).toEqual(['Up to 45 seconds', 'Up to 2 minutes']);
		expect(reasoningStops(reasoningMenu(native), chatDefaults, {}, t).map((stop) => stop.label)).toEqual(['Off', 'Low', 'High', 'Very high']);
		// A level that only this model knows keeps its name.
		expect(reasoningStops(reasoningMenu(native, { levels: ['deep'] }), chatDefaults, {}, t).at(-1)).toMatchObject({ value: 'deep', label: 'deep' });
	});

	it('has one default: what was saved for the model, then the level in its file, then high', () => {
		const budget = reasoningMenu(toggle);
		expect(levelOf(budget, toggle, 'default')).toBe('high');
		expect(levelOf(budget, toggle, undefined)).toBe('high');
		expect(levelOf(budget, toggle, 'off')).toBe('off');
		expect(levelOf(budget, toggle, 'low')).toBe('low');
		// What the conversation chose comes before all of them.
		expect(levelOf(budget, toggle, 'low', 'max')).toBe('max');
		expect(levelOf(reasoningMenu(native), native, 'default')).toBe('high');
		const known = readReasoningCapabilities({ supports_thinking: true, reasoning_effort_levels: ['low', 'high'], reasoning_effort_default: 'high' });
		expect(levelOf(reasoningMenu(known), known, 'default')).toBe('high');
		// A level that the model does not have gives the closest one.
		expect(levelOf(reasoningMenu(known), known, 'medium')).toBe('low');
		expect(levelOf(reasoningMenu(known), known, 'max')).toBe('high');
		// The maker of the model chose to have no thinking.
		const quiet = readReasoningCapabilities({ supports_thinking: true, supports_thinking_toggle: true, reasoning_effort_levels: ['none', 'low', 'high'], reasoning_effort_default: 'none' });
		expect(levelOf(reasoningMenu(quiet), quiet, 'default')).toBe('off');
		expect(levelOf(reasoningMenu(readReasoningCapabilities({})), undefined, 'high')).toBeUndefined();
	});

	// The manager gives the same answers from the same file (test-reasoning-depth.cpp).
	const shared = JSON.parse(readFileSync('../sparkmoe/tests/reasoning-cases.json', 'utf8')) as {
		models: Record<string, unknown>;
		cases: { model: string; saved: string; level: string; own?: ReasoningProfile; general?: Partial<typeof chatDefaults>; body: Record<string, unknown> }[];
	};
	it.each(shared.cases)('gives the depth $saved of the model "$model" as the manager does', async ({ model, saved, level, own, general, body }) => {
		const caps = readReasoningCapabilities(shared.models[model]);
		expect(levelOf(reasoningMenu(caps, own), caps, saved) ?? '').toBe(level);
		const settings = { ...chatDefaults, ...general };
		const sent = await buildRequest([user('u', 'Hello')], settings, { model: 'm', vision: false, reasoning: reasoningRequest(settings, caps, own, {}, saved) }, read);
		const depth = ['chat_template_kwargs', 'reasoning_effort', 'thinking_budget_tokens'].filter((key) => key in sent).map((key) => [key, sent[key]]);
		expect(Object.fromEntries(depth)).toEqual(body);
	});

	it('uses the native off toggle first, the profile next and a zero budget last', async () => {
		expect(await request('off', toggle, { off: 'none' })).toMatchObject({ chat_template_kwargs: { enable_thinking: false } });
		expect(await request('off', native, { off: 'no_think' })).toMatchObject({ reasoning_effort: 'no_think' });
		const forced = await request('off', native, {}, { reasoning_effort: 'high', enable_thinking: true }, true);
		expect(forced).toMatchObject({ reasoning_effort: 'high', chat_template_kwargs: { enable_thinking: true }, thinking_budget_tokens: 0 });
		const defaultThenOff = await request('off', supported);
		expect(defaultThenOff).toMatchObject({ thinking_budget_tokens: 0 });
		expect(defaultThenOff).not.toHaveProperty('reasoning_effort');
		expect(defaultThenOff).not.toHaveProperty('chat_template_kwargs');
	});

	it('keeps the time budget in the client and supports model overrides', async () => {
		expect(await request('medium', toggle, { message: 'Finish', seconds: { medium: 5 } }, {}, true)).toMatchObject({ thinking_budget_tokens: -1, reasoning_control: true, reasoning_budget_message: 'Finish' });
		expect(reasoningRequest({ ...chatDefaults, reasoning: 'medium', reasoningUnit: 'time' }, toggle, { seconds: { medium: 5 } }).seconds).toBe(5);
		expect(reasoningRequest({ ...chatDefaults, reasoning: 'medium', reasoningUnit: 'time' }, native).seconds).toBeUndefined();
	});

	afterEach(() => vi.useRealTimers());
	it('starts on the first reasoning delta, sends once, and resets per block', async () => {
		vi.useFakeTimers();
		const control = vi.fn(async () => true);
		const timer = new ReasoningTimer(5, control);
		await vi.advanceTimersByTimeAsync(50_000);
		expect(control).not.toHaveBeenCalled();
		timer.start();
		await vi.advanceTimersByTimeAsync(4000);
		timer.start();
		await vi.advanceTimersByTimeAsync(1000);
		await timer.stop();
		expect(control).toHaveBeenCalledTimes(1);
		timer.finish();
		timer.start();
		await timer.stop();
		await vi.advanceTimersByTimeAsync(50_000);
		expect(control).toHaveBeenCalledTimes(2);
		timer.finish();
		timer.start();
		timer.finish();
		await vi.advanceTimersByTimeAsync(50_000);
		expect(control).toHaveBeenCalledTimes(2);
	});
});

it('computes a combined decode rate and keeps one fraction digit in the card', () => {
	const round = (id: string, predicted_n: number, predicted_ms: number): ChatMessage => ({
		...user(id, ''), role: 'assistant', timings: { predicted_n, predicted_ms }
	});
	const tool: ChatMessage = { ...user('t', ''), role: 'tool' };
	const answer = turnsOf([round('a', 4, 400), tool, round('b', 5, 600)])[0];
	if (answer?.kind !== 'answer') throw Error('Expected a combined answer');
	expect(timingsOf(answer)?.predicted_per_second).toBe(7);
	expect(formatNumber('en', 7, 1, 1)).toBe('7.0');
	expect(formatNumber('en', 0, 1, 1)).toBe('0.0');
});

const matrixPath = process.env.SPARK_WAVE_C_CAPS;
it.skipIf(!matrixPath)('uses the real engine capabilities of the Wave C template matrix', async () => {
	const matrix: Record<string, unknown> = JSON.parse(readFileSync(matrixPath!, 'utf8'));
	const cases = {
		'Qwen-Qwen3-0.6B': { toggle: true, native: false, thinking: true },
		'Qwen3.5-4B': { toggle: true, native: false, thinking: true },
		'Qwen4-35B-A3B': { toggle: true, native: true, thinking: true },
		'openai-gpt-oss-120b': { toggle: false, native: true, thinking: true },
		'IFM-K2-Horizon': { toggle: false, native: true, thinking: true },
		'Qwen-QwQ-32B': { toggle: true, native: false, thinking: true },
		'deepseek-ai-DeepSeek-R1-Distill-Qwen-32B': { toggle: true, native: false, thinking: true },
		'Qwen-Qwen2.5-7B-Instruct': { toggle: false, native: false, thinking: false }
	};
	for (const [model, expected] of Object.entries(cases)) {
		expect(matrix, model).toHaveProperty([model]);
		const caps = readReasoningCapabilities(matrix[model]);
		const { choices, native } = reasoningMenu(caps);
		expect(caps.supported, model).toBe(expected.thinking);
		expect(caps.toggle, model).toBe(expected.toggle);
		expect(native.length > 0, model).toBe(expected.native);
		if (!expected.thinking) expect(choices, model).toEqual([]);
		for (const choice of choices) {
			const settings = { ...chatDefaults, reasoning: choice };
			const reasoning = reasoningRequest(settings, caps, {}, { reasoning_effort: 'high' });
			const body = await buildRequest([user('u', 'One turn')], settings, { model, vision: false, reasoning }, read);
			if (choice === 'model') {
				// The same as the level where its default stands.
				const standing = { ...chatDefaults, reasoning: levelOf(reasoningMenu(caps), caps, 'default')! };
				expect(body, model).toEqual(await buildRequest([user('u', 'One turn')], standing, { model, vision: false, reasoning: reasoningRequest(standing, caps, {}, { reasoning_effort: 'high' }) }, read));
			} else if (choice === 'off') {
				if (expected.toggle) expect(body, model).toMatchObject({ chat_template_kwargs: { enable_thinking: false } });
				else expect(body, model).toMatchObject({ reasoning_effort: 'high', thinking_budget_tokens: 0 });
			} else if (expected.native) {
				expect(body, model).toMatchObject({ reasoning_effort: choice });
				expect(body, model).not.toHaveProperty('thinking_budget_tokens');
			} else {
				const amounts = { low: 512, medium: 2048, high: 8192, max: -1 };
				expect(body, model).toMatchObject({ chat_template_kwargs: { enable_thinking: true }, thinking_budget_tokens: amounts[choice as keyof typeof amounts] });
			}
		}
	}
});
