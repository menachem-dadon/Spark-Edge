// Runs the browser tests in groups at the same time. Each group has its own test server, port and results folder.
// The speed tests run alone at the end, so other groups do not change their results.
// Usage: node tests/e2e/run-groups.mjs [--groups=3] [--failed] [--build] [chat.spec.ts ...]
// The names of spec files run only these.
// --failed runs only the tests that failed in the last run. --build builds the UI first.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '../..');
const results = join(root, 'test-results');
const timesFile = join(results, 'times.json');
const failedFile = join(results, 'failed.json');
const ALONE = ['perf.spec.ts', 'wave-ui14-motion.spec.ts', 'wave-ui15-motion.spec.ts', 'wave-ui16-motion.spec.ts', 'wave-ui17-motion.spec.ts'];
const args = process.argv.slice(2);
const groupCount = Math.max(1, Number(args.find((arg) => arg.startsWith('--groups='))?.slice(9) ?? 3));
const basePort = Number(process.env.SPARK_UI_TEST_PORT ?? 4179);

function readJson(file, fallback) {
	try {
		return JSON.parse(readFileSync(file, 'utf8'));
	} catch {
		return fallback;
	}
}

if (args.includes('--build')) {
	const built = spawnSync('npm run build', { cwd: root, stdio: 'inherit', shell: true });
	if (built.status) process.exit(built.status);
}
if (!existsSync(join(root, 'dist/index.html'))) throw new Error('No UI build in dist. Run with --build.');
mkdirSync(results, { recursive: true });

const times = readJson(timesFile, {});
const chosen = args.filter((arg) => !arg.startsWith('--'));
const specs = readdirSync(here).filter((name) => name.endsWith('.spec.ts') && (!chosen.length || chosen.includes(name)));
if (chosen.length > specs.length) throw new Error('A chosen spec file does not exist.');
// Seconds of the last run, or an estimate from the number of tests.
const weight = (name) => times[name] ?? 1.5 * (readFileSync(join(here, name), 'utf8').match(/^\s*test\(/gm)?.length ?? 1);

const seconds = {};
const failed = [];
let passed = 0;

function collect(suite) {
	for (const spec of suite.specs ?? []) {
		for (const test of spec.tests) {
			for (const result of test.results) seconds[spec.file] = (seconds[spec.file] ?? 0) + result.duration / 1000;
			if (test.status === 'unexpected' || test.status === 'flaky') failed.push(`${spec.file}:${spec.line}`);
			else if (test.status === 'expected') passed += 1;
		}
	}
	for (const child of suite.suites ?? []) collect(child);
}

// Playwright reads a file name as a pattern, and "parity.spec.ts" alone would run every other parity file too.
const pattern = (target) => `[\\\\/]${target.replaceAll('.', '\\.')}`;

function run(id, targets) {
	const report = join(results, `report-${id}.json`);
	writeFileSync(report, '');
	return new Promise((done) => {
		const child = spawn(process.execPath, [join(root, 'node_modules/@playwright/test/cli.js'), 'test', ...targets.map(pattern), '--reporter=list,json', `--output=test-results/group-${id}`], {
			cwd: root,
			env: { ...process.env, SPARK_UI_TEST_PORT: String(basePort + id), SPARK_UI_TEST_PREBUILT: '1', PLAYWRIGHT_JSON_OUTPUT_NAME: report }
		});
		let output = '';
		child.stdout.on('data', (data) => (output += data));
		child.stderr.on('data', (data) => (output += data));
		child.on('close', (code) => {
			console.log(`\n=== group ${id}: ${targets.join(' ')}\n${output}`);
			const data = readJson(report, null);
			for (const suite of data?.suites ?? []) collect(suite);
			// A group that stopped before its tests has no report.
			if (code && !data?.suites?.length) failed.push(...targets);
			done(code ?? 1);
		});
	});
}

// The speed tests start when the computer is quiet: under 15% use for 5 seconds. After 90 seconds they start anyway.
async function quiet() {
	const read = () => cpus().reduce((sum, { times }) => ({ idle: sum.idle + times.idle, all: sum.all + times.user + times.nice + times.sys + times.idle + times.irq }), { idle: 0, all: 0 });
	let last = read();
	let calm = 0;
	for (let second = 0; second < 90 && calm < 5; second++) {
		await new Promise((next) => setTimeout(next, 1000));
		const now = read();
		calm = 1 - (now.idle - last.idle) / Math.max(1, now.all - last.all) < 0.15 ? calm + 1 : 0;
		last = now;
	}
	console.log(calm < 5 ? 'The computer is busy, so the speed tests can be slow.' : 'The computer is quiet, the speed tests start.');
}

const started = Date.now();
let codes;
if (args.includes('--failed')) {
	const last = readJson(failedFile, []);
	if (!last.length) throw new Error('The last run has no failed tests.');
	codes = [await run(0, last)];
} else {
	const groups = Array.from({ length: groupCount }, () => ({ total: 0, names: [] }));
	for (const name of specs.filter((item) => !ALONE.includes(item)).sort((a, b) => weight(b) - weight(a))) {
		const group = groups.reduce((least, item) => (item.total < least.total ? item : least));
		group.names.push(name);
		group.total += weight(name);
	}
	codes = await Promise.all(groups.filter((group) => group.names.length).map((group, index) => run(index, group.names)));
	const alone = specs.filter((name) => ALONE.includes(name));
	if (alone.length) {
		await quiet();
		codes.push(await run(groupCount, alone));
	}
	writeFileSync(timesFile, JSON.stringify({ ...times, ...seconds }, null, '\t'));
}
writeFileSync(failedFile, JSON.stringify([...new Set(failed)]));
console.log(`\n${passed} passed, ${failed.length} failed in ${Math.round((Date.now() - started) / 1000)} s`);
for (const name of failed) console.log(`  failed: ${name}`);
process.exit(codes.some((code) => code) ? 1 : 0);
