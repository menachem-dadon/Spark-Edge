// The tools that run in this window: code and math in the closed box.
import { runInSandbox, type RunResult } from './sandbox';

export interface WindowToolContext {
	// The math library may be used from code.
	math: boolean;
	signal: AbortSignal;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const list = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

export async function runWindowTool(name: string, values: Record<string, unknown>, context: WindowToolContext): Promise<RunResult> {
	if (name === 'symbolic_math') {
		const math = { expression: text(values.expression).trim(), equations: list(values.equations), variables: list(values.variables) };
		if (!math.expression && math.equations.length === 0) return { text: 'Send an expression or equations.', error: true };
		return runInSandbox({ math, library: true }, context.signal);
	}
	const code = text(values.code);
	if (!code.trim()) return { text: 'Send the code to run.', error: true };
	return runInSandbox({ code, library: context.math && /\bnerdamer\b/.test(code) }, context.signal);
}
