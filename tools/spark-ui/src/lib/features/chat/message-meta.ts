// The time goes with every message of the user and stays the same in later requests, so the engine does not read the chat again.
export function messageMeta(now: Date, online?: boolean): string {
	const time = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
	return `<now>${time.format(now)}${online === false ? ', offline' : ''}</now>`;
}

// The time closes the message. At its top, a model that thinks first took the time of an earlier message for the current one
// (Gemma 4 E2B: right in 2 of 8 tries, and in all of them from the end). A message without words has only the time.
export function withMeta(content: string, meta: string): string {
	return content ? `${content}\n${meta.trim()}` : meta.trim();
}

// The longer block of earlier versions.
export const isOldMeta = (text: string) => text.includes('<meta>');

// Every message has its own time, so the text says which one counts: a small model answered with the first one it saw. The
// words were chosen by what Gemma 4 E2B answers with them; others made it copy the tag or say that it has no clock.
const NOW_RULE = 'The <now> at the end of a user message is the time it was sent. When asked for the time or the date, answer from the <now> of the last message. Never write <now>, and do not mention it otherwise.';
// The text that a conversation keeps, written by a version with another rule. It is written again, once.
export const isOldContext = (text: string) => !text.includes(NOW_RULE);

export function sparkInstructions(model: string, cutoff: string, user: string, locale: string): string {
	return [
		`You are ${model} in Spark Edge on Windows.${cutoff ? ` Knowledge cutoff: ${cutoff}.` : ''}`,
		user && `The user is ${user}.`,
		locale && `User locale: ${locale}.`,
		NOW_RULE,
		'If you can search, do so for facts that may have changed.',
		"Reply in the language of the user's message."
	].filter(Boolean).join('\n');
}
