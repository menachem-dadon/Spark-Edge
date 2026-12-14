// Resources of MCP servers as files of a message, and the addresses of their templates.
import type { McpContent, McpPromptMessage, McpPromptPart } from './types';

// The last part of an address, or the address when it has none.
export function nameOfUri(uri: string): string {
	const path = uri.replace(/[?#].*$/, '').replace(/\/+$/, '');
	const last = path.slice(path.lastIndexOf('/') + 1);
	try {
		return decodeURIComponent(last) || uri;
	} catch {
		return last || uri;
	}
}

function bytesOf(base64: string): Uint8Array<ArrayBuffer> {
	const binary = atob(base64.replace(/\s+/g, ''));
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
	return bytes;
}

// What a resource returned, as files. Text stays text whatever its type says, so the model can read it.
export function filesOf(contents: readonly McpContent[], name: string): File[] {
	const many = contents.length > 1;
	return contents
		.filter((item) => item.blob !== undefined || item.text?.trim())
		.map((item) => {
			const own = many ? nameOfUri(item.uri) : name;
			if (item.blob !== undefined) return new File([bytesOf(item.blob)], own, { type: item.mimeType ?? 'application/octet-stream' });
			return new File([item.text ?? ''], own, { type: 'text/plain' });
		});
}

// The names in an address template such as "file:///{path}" or "db://{table}/{+where}" (RFC 6570, the simple forms).
export function variablesOf(template: string): string[] {
	const names = [...template.matchAll(/\{([+#./;?&]?)([^{}]+)\}/g)].flatMap((match) => (match[2] ?? '').split(',').map((name) => name.trim().replace(/\*$|:\d+$/, '')));
	return [...new Set(names.filter(Boolean))];
}

export function expandTemplate(template: string, values: Record<string, string>): string {
	return template.replace(/\{([+#./;?&]?)([^{}]+)\}/g, (_, kind: string, list: string) => {
		const names = list.split(',').map((name) => name.trim().replace(/\*$|:\d+$/, ''));
		const given = names.filter((name) => values[name]);
		const value = (name: string) => (kind === '+' || kind === '#' ? encodeURI(values[name] ?? '') : encodeURIComponent(values[name] ?? ''));
		if (given.length === 0) return '';
		if (kind === '?' || kind === '&') return kind + given.map((name) => `${name}=${value(name)}`).join('&');
		if (kind === ';') return given.map((name) => `;${name}=${value(name)}`).join('');
		if (kind === '/' || kind === '.') return given.map((name) => kind + value(name)).join('');
		return (kind === '#' ? '#' : '') + given.map(value).join(',');
	});
}

// The text of a prompt from a server, for the message box, and the files that came with it.
export function promptContent(messages: readonly McpPromptMessage[], name: string): { text: string; files: File[] } {
	const texts: string[] = [];
	const files: File[] = [];
	const add = (part: McpPromptPart) => {
		if (part.type === 'text' && part.text) texts.push(part.text);
		else if (part.type === 'resource' && part.resource) files.push(...filesOf([part.resource], nameOfUri(part.resource.uri)));
		else if ((part.type === 'image' || part.type === 'audio') && part.data) files.push(new File([bytesOf(part.data)], `${name}.${(part.mimeType ?? '').split('/')[1] ?? 'bin'}`, { type: part.mimeType ?? '' }));
	};
	for (const message of messages) for (const part of Array.isArray(message.content) ? message.content : [message.content]) add(part);
	return { text: texts.join('\n\n'), files };
}
