// Gives the user a file or copied text. Both work without the manager.

// The name of a file from any text, without the characters and the names that Windows keeps for itself.
export function fileStem(name: string, fallback = 'Spark Edge'): string {
	// eslint-disable-next-line no-control-regex
	const text = [...name.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ')].slice(0, 80).join('').replace(/^[ .]+|[ .]+$/g, '');
	if (!text) return fallback;
	return /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(text) ? `_${text}` : text;
}

export function saveFile(content: Blob | string, name: string): void {
	const link = document.createElement('a');
	link.href = URL.createObjectURL(typeof content === 'string' ? new Blob([content], { type: 'text/plain' }) : content);
	link.download = name;
	link.click();
	// The browser reads the address after the click.
	setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

// Saves a file that the manager makes. The manager names it.
export function saveLink(url: string): void {
	const link = document.createElement('a');
	link.href = url;
	link.download = '';
	link.click();
}

export async function copyText(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		return false;
	}
}
