import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { bundleParts, fixedParts } from '../../licenses';

// The list of licenses in Settings > About is built with the UI (wave UI-8.1). Vitest runs in the folder of the UI.
const ui = process.cwd();
const modules = resolve(ui, 'node_modules').replace(/\\/g, '/');

describe('licenses', () => {
	it('names each package of the bundle once, also from virtual and nested modules', () => {
		const parts = bundleParts([
			`\0${modules}/dayjs/dayjs.min.js?commonjs-module`,
			`${modules}/dayjs/esm/index.js`,
			`${modules}/@floating-ui/dom/dist/floating-ui.dom.mjs`,
			`${modules}/khroma/dist/index.js`,
			'\0virtual:spark-tokens.css',
			'C:/repo/src/routes/+page.svelte'
		]);
		expect(parts.map((part) => part.name)).toEqual(['@floating-ui/dom', 'dayjs', 'khroma']);
		const dayjs = parts.find((part) => part.name === 'dayjs');
		expect(dayjs?.version).toMatch(/^\d+\.\d+/);
		expect(dayjs?.license).toBe('MIT');
		expect(dayjs?.text).toContain('Permission is hereby granted');
		// khroma has no license field: its license file names it
		expect(parts.find((part) => part.name === 'khroma')?.license).toBe('MIT');
	});

	it('has the text of the parts outside the bundle', () => {
		const fixed = fixedParts(resolve(ui, '../..'), ui);
		for (const name of ['Spark Edge', 'llama.cpp (ggml)', 'cpp-httplib', 'nlohmann/json', 'Tabler Icons', 'nerdamer-prime', 'big-integer', 'decimal.js']) {
			expect(fixed.find((part) => part.name === name)?.text.length, name).toBeGreaterThan(200);
		}
		expect(fixed.find((part) => part.name === 'Tabler Icons')?.text).toContain('Copyright (c) 2020-2026');
	});

	it('lists the speech recognition and its models (wave UI-11)', () => {
		const fixed = fixedParts(resolve(ui, '../..'), ui);
		const part = (name: string) => fixed.find((item) => item.name.startsWith(name));
		expect(part('sherpa-onnx')).toMatchObject({ license: 'Apache-2.0', version: expect.stringMatching(/^\d+\.\d+/) });
		expect(part('sherpa-onnx')?.text).toContain('Apache License');
		expect(part('ONNX Runtime')?.text).toContain('Permission is hereby granted');
		expect(part('ivrit.ai Zipformer')?.text).toContain('Creative Commons Attribution 4.0');
		expect(part('Whisper')?.text).toContain('Copyright (c) 2022 OpenAI');
	});

	it('lists the Heebo font with its Open Font License (wave UI-8.2)', () => {
		const heebo = fixedParts(resolve(ui, '../..'), ui).find((part) => part.name === 'Heebo');
		expect(heebo?.license).toBe('OFL-1.1');
		expect(heebo?.text).toContain('SIL OPEN FONT LICENSE Version 1.1');
		expect(heebo?.text).toContain('The Heebo Project Authors');
	});

	it('lists the logos of the model makers with their MIT license (wave UI-8.4)', () => {
		const icons = fixedParts(resolve(ui, '../..'), ui).find((part) => part.name.startsWith('LobeHub Icons'));
		expect(icons?.license).toBe('MIT');
		expect(icons?.text).toContain('Copyright (c) 2023 LobeHub');
		expect(icons?.text).toContain('trademarks of their owners');
	});

	it('keeps the font files of the UI and the prototype the same as the package they come from', () => {
		const repo = resolve(ui, '../..');
		for (const subset of ['hebrew', 'latin', 'latin-ext']) {
			const file = `heebo-${subset}-wght-normal.woff2`;
			const source = readFileSync(resolve(modules, '@fontsource-variable/heebo/files', file));
			expect(readFileSync(resolve(ui, 'src/lib/design-system/fonts', file)).equals(source), file).toBe(true);
			expect(readFileSync(resolve(repo, 'docs/ui-prototype/fonts', file)).equals(source), `prototype ${file}`).toBe(true);
		}
		// Git can write the text files of a Windows checkout with CRLF.
		const text = (file: string) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
		const license = text(resolve(modules, '@fontsource-variable/heebo/LICENSE'));
		expect(text(resolve(ui, 'licenses/heebo-OFL.txt'))).toBe(license);
		expect(text(resolve(repo, 'docs/ui-prototype/fonts/OFL.txt'))).toBe(license);
	});
});
