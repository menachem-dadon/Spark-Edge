// A short title for a new conversation, written by the helper model (4.14). It runs as a background request, so it waits for
// the answers the user is waiting for.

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

// The conversation id goes with the request, so the list of requests can say what it was for.
export async function writeTitle(prompt: string, conversation: string, signal?: AbortSignal): Promise<string> {
	const response = await fetch('/v1/chat/completions', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-Spark-Priority': 'background', 'X-Spark-Conversation': conversation },
		body: JSON.stringify({ model: 'spark-edge-background', messages: [{ role: 'user', content: prompt }], stream: false, max_tokens: 64, temperature: 0.3, chat_template_kwargs: { enable_thinking: false } }),
		signal
	});
	if (!response.ok) return '';
	const body = (await response.json()) as { choices?: { message?: { content?: string | null } }[] };
	return cleanTitle(body.choices?.[0]?.message?.content ?? '');
}
