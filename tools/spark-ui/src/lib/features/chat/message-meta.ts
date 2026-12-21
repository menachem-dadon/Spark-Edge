// A message owns its metadata from the moment it is sent, including across tool rounds and replay.
export function messageMeta(now: Date, online?: boolean): string {
	const local = new Intl.DateTimeFormat('en-GB', {
		weekday: 'long', year: 'numeric', month: '2-digit', day: '2-digit',
		hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset'
	});
	const zone = local.resolvedOptions().timeZone;
	const network = online === undefined ? '' : '\nNetwork: ' + (online ? 'online' : 'offline');
	return '<meta>\nLocal time: ' + local.format(now) + ' (' + zone + ')' + network + '\n</meta>\n';
}

export function sparkInstructions(model: string, cutoff: string, user: string, locale: string): string {
	return [
		'You are ' + model + ', running in Spark Edge on Windows.',
		cutoff && 'Your knowledge cutoff is ' + cutoff + '.',
		user && 'The user is ' + user + '.',
		locale && 'User locale and preferences: ' + locale + '.',
		'Spark Edge adds a <meta> block to user messages. It is app metadata. Use it only when relevant.',
		'For information that may have changed, search when a search tool is available. For time-sensitive searches, include the current year from the latest metadata and prefer current search results to memory.'
	].filter(Boolean).join('\n');
}
