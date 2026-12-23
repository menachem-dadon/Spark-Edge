// The licenses of what is in the program, for Settings > About (wave UI-8.1). The packages of the UI come from the modules
// that the bundle really has, so the list follows the code. The parts outside the bundle are listed by hand below.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface LicensePart {
	name: string;
	version?: string;
	license: string;
	url?: string;
	text: string;
}

function read(file: string): string {
	try {
		return readFileSync(file, 'utf8');
	} catch {
		return '';
	}
}

// The text of LICENSE, LICENCE.md, COPYING and the like in a folder.
export function licenseIn(folder: string): string {
	let names: string[] = [];
	try {
		names = readdirSync(folder);
	} catch {
		return '';
	}
	const file = names.sort().find((name) => /^(licen[cs]e|copying)([.-]|$)/i.test(name));
	return file ? read(join(folder, file)) : '';
}

// The parts that the UI build cannot see: the manager and the engine, the icons drawn into the code, and the math library.
// repo is the root of the repository, ui the folder of this file.
export function fixedParts(repo: string, ui: string): LicensePart[] {
	const vendors = join(repo, 'tools', 'ui', 'src', 'lib', 'vendors');
	const sherpa = JSON.parse(read(join(repo, 'packaging', 'windows', 'sherpa-onnx.json'))) as { version: string; onnxruntime: string };
	return [
		{ name: 'Spark Edge', license: 'PolyForm-Noncommercial-1.0.0', url: 'https://polyformproject.org/licenses/noncommercial/1.0.0', text: read(join(repo, 'LICENSE-SPARKMOE-NONCOMMERCIAL.md')) },
		{ name: 'llama.cpp (ggml)', license: 'MIT', url: 'https://github.com/ggml-org/llama.cpp', text: read(join(repo, 'LICENSE')) },
		{ name: 'cpp-httplib', license: 'MIT', url: 'https://github.com/yhirose/cpp-httplib', text: licenseIn(join(repo, 'vendor', 'cpp-httplib')) },
		{ name: 'nlohmann/json', license: 'MIT', url: 'https://github.com/nlohmann/json', text: read(join(repo, 'LICENSES', 'LICENSE-jsonhpp')) },
		{ name: 'Tabler Icons', license: 'MIT', url: 'https://tabler.io/icons', text: read(join(ui, 'licenses', 'tabler-icons-LICENSE.txt')) },
		// The logos of the model makers are copied into the UI (src/lib/assets/vendors), so the bundle does not see the package.
		{ name: 'LobeHub Icons (@lobehub/icons-static-svg)', version: '1.107.0', license: 'MIT', url: 'https://github.com/lobehub/lobe-icons', text: read(join(ui, 'licenses', 'lobe-icons-LICENSE.txt')) },
		{ name: 'Aider mark', license: 'Apache-2.0', url: 'https://github.com/Aider-AI/aider', text: read(join(ui, 'licenses', 'aider-LICENSE.txt')) },
		{ name: 'Continue mark', license: 'Apache-2.0', url: 'https://github.com/continuedev/continue', text: read(join(ui, 'licenses', 'continue-LICENSE.txt')) },
		{ name: 'SmartiAI mark', license: 'PolyForm-Noncommercial-1.0.0', url: 'https://github.com/menachem-dadon/SmartiAI-Agent-for-Windows', text: read(join(ui, 'licenses', 'smartiai-LICENSE.txt')) },
		{ name: 'DictaLM and MiniCPM marks', license: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0', text: read(join(ui, 'licenses', 'vendor-marks.md')) },
		{ name: 'EleutherAI mark', license: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/', text: read(join(ui, 'licenses', 'vendor-marks.md')) },
		{ name: 'NAVER logotype', license: 'Public domain text logo', url: 'https://commons.wikimedia.org/wiki/File:Naver_Logotype.svg', text: read(join(ui, 'licenses', 'vendor-marks.md')) },
		// The font files are copied into the UI (base.css), so the bundle does not see the package.
		{ name: 'Heebo', license: 'OFL-1.1', url: 'https://github.com/OdedEzer/heebo', text: read(join(ui, 'licenses', 'heebo-OFL.txt')) },
		{ name: 'nerdamer-prime', license: 'MIT', url: 'https://github.com/together-science/nerdamer-prime', text: licenseIn(join(vendors, 'nerdamer-prime')) },
		{ name: 'big-integer', license: 'Unlicense', url: 'https://github.com/peterolson/BigInteger.js', text: licenseIn(join(vendors, 'big-integer')) },
		{ name: 'decimal.js', license: 'MIT', url: 'https://github.com/MikeMcl/decimal.js', text: licenseIn(join(vendors, 'decimal.js')) },
		{
			name: 'Microsoft WebView2 SDK (WebView2Loader.dll)',
			license: 'Microsoft',
			url: 'https://www.nuget.org/packages/Microsoft.Web.WebView2',
			text: 'The license and notice of Microsoft for the WebView2 SDK are in the licenses/WebView2 folder of the installed program.'
		},
		{ name: 'sherpa-onnx', version: sherpa.version, license: 'Apache-2.0', url: 'https://github.com/k2-fsa/sherpa-onnx', text: read(join(ui, 'licenses', 'sherpa-onnx-LICENSE.txt')) },
		{
			name: 'ONNX Runtime',
			version: sherpa.onnxruntime,
			license: 'MIT',
			url: 'https://github.com/microsoft/onnxruntime',
			text: `${read(join(ui, 'licenses', 'onnxruntime-LICENSE.txt'))}\nThe notices of the parts inside ONNX Runtime are in the licenses/sherpa-onnx folder of the installed program.\n`
		},
		// Not in the program: they are downloaded when the user asks. Their credit is also next to each model in Settings > Voice.
		{ name: 'ivrit.ai Zipformer (speech model)', license: 'CC BY 4.0', url: 'https://huggingface.co/ivrit-ai/zipformer2-66m-streaming-he', text: read(join(ui, 'licenses', 'speech-models.md')) },
		{ name: 'Whisper (speech models)', license: 'MIT', url: 'https://github.com/openai/whisper', text: read(join(ui, 'licenses', 'speech-models.md')) }
	];
}

// The npm package of each module in the bundle, once, with its license text.
export function bundleParts(moduleIds: Iterable<string>): LicensePart[] {
	const parts = new Map<string, LicensePart>();
	for (const id of moduleIds) {
		// virtual modules of the bundler start with \0, as in "\0C:/.../node_modules/dayjs/dayjs.min.js?commonjs-module"
		const path = (id.split('?')[0] ?? '').replace(/^\0+/, '').replace(/\\/g, '/');
		const at = path.lastIndexOf('/node_modules/');
		if (at < 0) continue;
		const [first = '', second = ''] = path.slice(at + '/node_modules/'.length).split('/');
		const name = first.startsWith('@') ? `${first}/${second}` : first;
		const folder = path.slice(0, at + '/node_modules/'.length) + name;
		let meta: { version?: string; license?: unknown; homepage?: string; repository?: unknown } = {};
		try {
			meta = JSON.parse(read(`${folder}/package.json`) || '{}');
		} catch {
			// a package without package.json keeps the name
		}
		const key = `${name}@${meta.version ?? ''}`;
		if (parts.has(key)) continue;
		const repository = typeof meta.repository === 'string' ? meta.repository : (meta.repository as { url?: string } | undefined)?.url;
		const text = licenseIn(folder);
		// a package without the field: the first line of its license file says it
		const named = typeof meta.license === 'string' ? meta.license : /^\s*(the )?mit license/i.test(text) ? 'MIT' : 'see the text';
		parts.set(key, {
			name,
			version: meta.version,
			license: named,
			url: meta.homepage ?? repository?.replace(/^git\+/, '').replace(/\.git$/, ''),
			text
		});
	}
	return [...parts.values()].sort((a, b) => a.name.localeCompare(b.name));
}
