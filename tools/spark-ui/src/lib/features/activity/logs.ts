// Reads the text of a log session into lines with a time and a severity.
// The manager writes "[2026-12-14 21:45:34] Spark Edge: text". The engine writes "0.02.098.067 I srv  func: text": minutes, seconds,
// milliseconds and microseconds since that process started. A loaded model is a process of its own, with "[port]" before its lines.

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';
export type LogFilter = 'all' | 'warn' | 'err';

export interface LogLine {
	id: number;
	time: string;
	level: LogLevel;
	text: string;
}

const MANAGER = /^\[(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\]\s?(.*)$/;
const ENGINE = /^(?:\[(\d+)\]\s*)?(\d+)\.(\d\d)\.(\d{3})\.(\d{3}) ([A-Z]) ?(.*)$/;
const CHILD = /^\[(\d+)\]\s?(.*)$/;

const levels: Record<string, LogLevel> = { E: 'ERROR', W: 'WARN' };

// The manager has no severity letters, so its own words say it.
function managerLevel(text: string): LogLevel {
	if (/\b(failed|error|cannot|could not|crashed)\b/i.test(text)) return 'ERROR';
	return /\b(warning|warn|retry|missing)\b/i.test(text) ? 'WARN' : 'INFO';
}

const two = (value: number) => String(value).padStart(2, '0');

function clockOf(ms: number): string {
	const time = new Date(ms);
	return `${two(time.getHours())}:${two(time.getMinutes())}:${two(time.getSeconds())}`;
}

export class LogReader {
	#rest = '';
	#next = 1;
	// The last known time of day.
	#wall = 0;
	// When each process started, worked out from the last known time when its first line came.
	readonly #started = new Map<string, number>();
	readonly #last = new Map<string, number>();
	#level: LogLevel = 'INFO';

	constructor(sessionStart = 0) {
		this.#wall = sessionStart;
	}

	// Adds the next part of the text. A line that did not end yet waits for the next part.
	read(content: string): LogLine[] {
		const parts = (this.#rest + content).split('\n');
		this.#rest = parts.pop() ?? '';
		return parts.flatMap((line) => this.#line(line.replace(/\r$/, '')));
	}

	#line(line: string): LogLine[] {
		if (!line.trim()) return [];
		const manager = MANAGER.exec(line);
		if (manager) {
			const [, year, month, day, hour, minute, second, text = ''] = manager;
			this.#wall = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)).getTime();
			this.#level = managerLevel(text);
			return [this.#make(this.#wall, this.#level, text.replace(/^Spark Edge: /, ''))];
		}
		const engine = ENGINE.exec(line);
		if (engine) {
			const [, port, minutes, seconds, milliseconds, , letter = 'I', text = ''] = engine;
			const source = port ?? '';
			const since = Number(minutes) * 60000 + Number(seconds) * 1000 + Number(milliseconds);
			// A clock that went back belongs to a new start of the process.
			if (!this.#started.has(source) || since < (this.#last.get(source) ?? 0) - 1000) this.#started.set(source, this.#wall - since);
			this.#last.set(source, since);
			const time = (this.#started.get(source) ?? 0) + since;
			if (this.#wall > 0) this.#wall = Math.max(this.#wall, time);
			this.#level = levels[letter] ?? 'INFO';
			return [this.#make(this.#wall > 0 ? time : 0, this.#level, (source ? `[${source}] ` : '') + text.trim())];
		}
		// A line without a time goes on from the one before it.
		const child = CHILD.exec(line);
		return [this.#make(this.#wall, this.#level, child ? `[${child[1]}] ${child[2]}` : line)];
	}

	#make(ms: number, level: LogLevel, text: string): LogLine {
		return { id: this.#next++, time: ms > 0 ? clockOf(ms) : '', level, text };
	}
}

// When a session started, from its file name: session-20261214-214534.log. 0 when the name is something else.
export function sessionTime(name: string): number {
	const match = /(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)/.exec(name);
	if (!match) return 0;
	const [year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0] = match.slice(1).map(Number);
	return new Date(year, month - 1, day, hour, minute, second).getTime();
}

export function filterLog(lines: readonly LogLine[], filter: LogFilter, query: string): LogLine[] {
	const text = query.trim().toLowerCase();
	return lines.filter((line) => (filter === 'all' || line.level === 'ERROR' || (filter === 'warn' && line.level === 'WARN')) && (!text || line.text.toLowerCase().includes(text)));
}
