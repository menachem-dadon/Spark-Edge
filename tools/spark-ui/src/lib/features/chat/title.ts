// A short title for a new conversation, written by the helper model (4.14), or without one by the model of the conversation
// (8.3.12). It runs as a background request, so it waits for the answers the user is waiting for.

import { runningOnly } from './engine';

export const TITLE_TEMPLATE =
	'Write a short title, at most 6 words, for the conversation below, in the language of the user. Answer with the title only, without quotes.\n\nUser: {{USER}}\n\nAssistant: {{ASSISTANT}}\n\nTitle:';

// The helper model is small, and the start of each message tells what it is about.
const MAX_PART = 1500;
const MAX_TITLE = 80;

export function titlePrompt(template: string, user: string, assistant: string): string {
	const values: Record<string, string> = { USER: user, ASSISTANT: assistant };
	return (template.trim() || TITLE_TEMPLATE).replace(/\{\{(USER|ASSISTANT)\}\}/g, (_, name: string) => (values[name] ?? '').slice(0, MAX_PART));
}

// The title in what the model wrote: without thinking, a "Title:" before it, quotes or a point after it. Empty when there is none.
export function cleanTitle(text: string): string {
	const visible = text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '');
	const line = visible.split(/\r?\n/).map((item) => item.trim()).find(Boolean) ?? '';
	const clean = line
		.replace(/^(title|subject|topic)\s*:\s*/i, '')
		.replace(/^[#*_`\s]+|[*_`\s]+$/g, '')
		.replace(/^["'\u05f4\u201c\u201d]+|["'\u05f4\u201c\u201d.]+$/g, '')
		.trim();
	return clean.length >= 2 && clean.length <= MAX_TITLE ? clean : '';
}

// The question that comes after the conversation when its own model writes the title.
export const TITLE_FOLLOW_UP = 'Write a short title, at most 6 words, for this conversation so far, in the language of the user. Answer with the title only, without quotes.';

// The request of the helper model: only the question, with the start of the two messages in it.
export function helperTitleBody(prompt: string): Record<string, unknown> {
	return { model: 'spark-edge-background', messages: [{ role: 'user', content: prompt }], stream: false, max_tokens: 64, temperature: 0.3, chat_template_kwargs: { enable_thinking: false } };
}

// The request of the model of the conversation: the same messages and tools as its next message, and the question after
// them. The engine then reads only the question, and the conversation stays at the start of its cache for the next message.
// A template the user wrote gets the two messages as the helper model does.
export function ownTitleBody(conversation: Record<string, unknown>, template: string, user: string, assistant: string): Record<string, unknown> {
	const question = template.trim() ? titlePrompt(template, user, assistant) : TITLE_FOLLOW_UP;
	const messages = [...((conversation.messages as unknown[] | undefined) ?? []), { role: 'user', content: question }];
	const tools = conversation.tools ? { tools: conversation.tools, tool_choice: 'none' } : {};
	return {
		model: conversation.model, messages, ...tools, stream: false, max_tokens: 32, temperature: 0.3,
		...(conversation.reasoning_effort === undefined ? {} : { reasoning_effort: conversation.reasoning_effort }),
		...(conversation.thinking_budget_tokens === undefined ? {} : { thinking_budget_tokens: conversation.thinking_budget_tokens }),
		...(conversation.chat_template_kwargs === undefined ? {} : { chat_template_kwargs: conversation.chat_template_kwargs })
	};
}

// The conversation id goes with the request, so the list of requests can say what it was for.
export async function writeTitle(body: Record<string, unknown>, conversation: string, signal?: AbortSignal): Promise<string> {
	const response = await fetch('/v1/chat/completions', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Spark-Priority': 'background', 'X-Spark-Conversation': conversation, ...runningOnly },
		body: JSON.stringify(body),
		signal
	});
	if (!response.ok) return '';
	const answer = (await response.json()) as { choices?: { message?: { content?: string | null } }[] };
	return cleanTitle(answer.choices?.[0]?.message?.content ?? '');
}
