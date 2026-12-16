import { describe, expect, it } from 'vitest';
import { readDiscoverInput } from '$lib/features/models/discover-input';

describe('the one box of discover and download (wave UI-8.4)', () => {
	it('finds a GGUF file link, from huggingface.co or hf.co, as a download or as a file page', () => {
		expect(readDiscoverInput('https://huggingface.co/Qwen/Qwen4-4B-Instruct-GGUF/resolve/main/Qwen4-4B-Instruct-Q8_0.gguf')).toEqual({
			kind: 'file',
			url: 'https://huggingface.co/Qwen/Qwen4-4B-Instruct-GGUF/resolve/main/Qwen4-4B-Instruct-Q8_0.gguf',
			name: 'Qwen4-4B-Instruct-Q8_0.gguf'
		});
		expect(readDiscoverInput('hf.co/unsloth/X-GGUF/blob/main/sub/X-Q4_K_M.gguf?download=true')).toEqual({ kind: 'file', url: 'https://huggingface.co/unsloth/X-GGUF/resolve/main/sub/X-Q4_K_M.gguf', name: 'X-Q4_K_M.gguf' });
	});

	it('finds a repository from its link or from owner/name', () => {
		expect(readDiscoverInput('https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF')).toEqual({ kind: 'repo', repo: 'unsloth/Qwen4-35B-A3B-GGUF' });
		expect(readDiscoverInput('https://hf.co/unsloth/Qwen4-35B-A3B-GGUF/tree/main')).toEqual({ kind: 'repo', repo: 'unsloth/Qwen4-35B-A3B-GGUF' });
		expect(readDiscoverInput('  unsloth/Qwen4-35B-A3B-GGUF ')).toEqual({ kind: 'repo', repo: 'unsloth/Qwen4-35B-A3B-GGUF' });
	});

	it('searches for any other text, and hands other links to the manager', () => {
		expect(readDiscoverInput('qwen 4b')).toEqual({ kind: 'search', text: 'qwen 4b' });
		expect(readDiscoverInput('a/b/c')).toEqual({ kind: 'search', text: 'a/b/c' });
		expect(readDiscoverInput('https://huggingface.co/datasets/x/y')).toEqual({ kind: 'file', url: 'https://huggingface.co/datasets/x/y', name: 'y' });
		expect(readDiscoverInput('https://example.com/model.bin')).toEqual({ kind: 'file', url: 'https://example.com/model.bin', name: 'model.bin' });
		expect(readDiscoverInput('   ')).toEqual({ kind: 'empty' });
	});
});
