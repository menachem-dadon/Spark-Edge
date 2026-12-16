import { describe, expect, it } from 'vitest';
import { attachmentText, buildRequest } from '$lib/features/chat/request';
import { chatDefaults } from '$lib/features/chat/settings';
import { TITLE_FOLLOW_UP, TITLE_TEMPLATE, titlePrompt } from '$lib/features/chat/title';
import { notRun } from '$lib/features/chat/tool-run';
import type { ChatMessage } from '$lib/features/chat/types';
import { allTools } from '$lib/features/tools/catalog';
import { toolDefaults } from '$lib/features/tools/settings';
import { translate } from '$lib/i18n';

// Everything that Spark Edge itself adds to a request to the model is in English, also when the window is in Hebrew
// (wave UI-8.1). Text that the user wrote is left out of the check.
const HEBREW = /[\u0590-\u05ff]/;

function withoutUserText(value: unknown, user: readonly string[]): string {
	let text = JSON.stringify(value);
	for (const part of user) text = text.split(JSON.stringify(part).slice(1, -1)).join('');
	return text;
}

describe('text for the model', () => {
	it('is in English when the window is in Hebrew', async () => {
		// the window is in Hebrew: its own texts are Hebrew
		expect(translate('he', 'about.licenses')).toMatch(HEBREW);
		const user = ['\u05de\u05d4 \u05db\u05ea\u05d5\u05d1 \u05d1\u05e7\u05d5\u05d1\u05e5?', '\u05d4\u05e2\u05e8\u05d5\u05ea \u05e9\u05dc\u05d9', 'notes.txt', '\u05d3\u05d5\u05d7.pdf', '\u05ea\u05d5\u05db\u05df \u05d4-PDF'];
		const path: ChatMessage[] = [
			{ id: 'u1', parent: null, children: ['a1'], role: 'user', content: user[0] ?? '', created_at: 1, extra: [{ type: 'text', name: user[2] ?? '', text: user[1] ?? '' }, { type: 'pdf', name: user[3] ?? '', text: user[4] ?? '' }] },
			{ id: 'a1', parent: 'u1', children: [], role: 'assistant', content: 'ok', created_at: 2 }
		];
		const tools = allTools([], toolDefaults).map((entry) => entry.definition);
		const body = await buildRequest(path, chatDefaults, { model: 'm', vision: true, tools }, async (id) => id);
		expect(withoutUserText(body, user)).not.toMatch(HEBREW);
		// every tool definition of the window, with all its options on
		const everything = allTools([], { ...toolDefaults, builtin: { ...toolDefaults.builtin, javascript: 'always', math: true } });
		expect(everything.length).toBeGreaterThan(0);
		expect(JSON.stringify(everything.map((entry) => entry.definition))).not.toMatch(HEBREW);
	});

	it('has no Hebrew in the fixed texts: tool results, file wrappers and the title prompt', () => {
		for (const text of Object.values(notRun)) expect(text).not.toMatch(HEBREW);
		expect(attachmentText('File', 'a', '')).not.toMatch(HEBREW);
		expect(TITLE_TEMPLATE).not.toMatch(HEBREW);
		expect(TITLE_FOLLOW_UP).not.toMatch(HEBREW);
		const prompt = titlePrompt('', '\u05e9\u05dc\u05d5\u05dd', '\u05d4\u05d9\u05d9');
		expect(prompt.replace('\u05e9\u05dc\u05d5\u05dd', '').replace('\u05d4\u05d9\u05d9', '')).not.toMatch(HEBREW);
	});
});
