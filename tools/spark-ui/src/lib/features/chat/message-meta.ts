// The time goes with every message of the user and stays the same in later requests, so the engine does not read the chat again.
export function messageMeta(now: Date, online?: boolean): string {
	const time = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
	return `<now>${time.format(now)}${online === false ? ', offline' : ''}</now>\n`;
}

// The longer block of earlier versions.
export const isOldMeta = (text: string) => text.includes('<meta>');

export function sparkInstructions(model: string, cutoff: string, user: string, locale: string): string {
	return [
		`You are ${model} in Spark Edge on Windows.${cutoff ? ` Knowledge cutoff: ${cutoff}.` : ''}`,
		user && `The user is ${user}.`,
		locale && `User locale: ${locale}.`,
		'<now> is the current time, hidden from the user. Never mention it.',
		'If you can search, do so for facts that may have changed.',
		"Reply in the language of the user's message."
	].filter(Boolean).join('\n');
}
