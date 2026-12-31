// Runs the browser tests in groups at the same time. Each group has its own test server, port and results folder.
// The speed tests run alone at the end, so other groups do not change their results.
// Usage: node tests/e2e/run-groups.mjs [--groups=3] [--failed] [--build] [chat.spec.ts ...]
// The names of spec files run only these.
// --failed runs only the tests that failed in the last run. --build builds the UI first.
// On GitHub (CI) the tests that failed run once more, alone. What passes only then is written as a warning.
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
const ALONE = ['perf.spec.ts', 'wave-ui14-motion.spec.ts', 'wave-ui15-motion.spec.ts', 'wave-ui16-motion.spec.ts', 'wave-ui17-motion.spec.ts', 'wave-ui19-motion.spec.ts', 'wave-ui20-motion.spec.ts'];
const args = process.argv.slice(2);
// The slow computers of GitHub fail a rare test without a reason. More failures than this are a real fault.
const SECOND_TRY_MOST = 5;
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
let passed = 0;

function collect(suite, failed) {
	for (const spec of suite.specs ?? []) {
		for (const test of spec.tests) {
			for (const result of test.results) seconds[spec.file] = (seconds[spec.file] ?? 0) + result.duration / 1000;
			if (test.status === 'unexpected' || test.status === 'flaky') {
				failed.push({ place: `${spec.file}:${spec.line}`, title: spec.title, error: test.results.at(-1)?.error?.message ?? '' });
			} else if (test.status === 'expected') passed += 1;
		}
	}
	for (const child of suite.suites ?? []) collect(child, failed);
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
			const failed = [];
			for (const suite of data?.suites ?? []) collect(suite, failed);
			// The group stopped for another reason than a test, for example before its tests, and then it has no report.
			const broken = Boolean(data?.errors?.length) || (code !== 0 && !failed.length);
			if (code && !data?.suites?.length) failed.push(...targets.map((place) => ({ place, title: '', error: '' })));
			done({ code: code ?? 1, failed, broken });
		});
	});
}

// The speed tests and the second try start when the computer is quiet: under 15% use for 5 seconds. After 90 seconds they start anyway.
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
	console.log(calm < 5 ? 'The computer is busy, so the next tests can be slow.' : 'The computer is quiet, the next tests start.');
}

// Shows on the page of the run, also when the run passes.
function warn({ place, title, error }) {
	const lines = error.replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter((line) => line.trim()).slice(0, 12);
	const text = [`${place} ${title}`, ...lines].join('\n');
	console.log(`::warning title=A browser test passed only in the second try::${text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')}`);
}

const started = Date.now();
let runs;
if (args.includes('--failed')) {
	const last = readJson(failedFile, []);
	if (!last.length) throw new Error('The last run has no failed tests.');
	runs = [await run(0, last)];
} else {
	const groups = Array.from({ length: groupCount }, () => ({ total: 0, names: [] }));
	for (const name of specs.filter((item) => !ALONE.includes(item)).sort((a, b) => weight(b) - weight(a))) {
		const group = groups.reduce((least, item) => (item.total < least.total ? item : least));
		group.names.push(name);
		group.total += weight(name);
	}
	runs = await Promise.all(groups.filter((group) => group.names.length).map((group, index) => run(index, group.names)));
	const alone = specs.filter((name) => ALONE.includes(name));
	if (alone.length) {
		await quiet();
		runs.push(await run(groupCount, alone));
	}
	writeFileSync(timesFile, JSON.stringify({ ...times, ...seconds }, null, '\t'));
}
let failed = runs.flatMap((group) => group.failed);
let code = runs.some((group) => group.code) ? 1 : 0;
const late = [];
if (process.env.CI && failed.length && failed.length <= SECOND_TRY_MOST && !runs.some((group) => group.broken)) {
	await quiet();
	const again = await run(groupCount + 1, [...new Set(failed.map((test) => test.place))]);
	if (!again.broken) {
		const still = new Set(again.failed.map((test) => test.place));
		late.push(...failed.filter((test) => !still.has(test.place)));
		failed = again.failed;
		code = again.code;
	}
}
writeFileSync(failedFile, JSON.stringify([...new Set(failed.map((test) => test.place))]));
console.log(`\n${passed} passed, ${failed.length} failed in ${Math.round((Date.now() - started) / 1000)} s`);
for (const test of failed) console.log(`  failed: ${test.place}`);
for (const test of late) console.log(`  passed only in the second try: ${test.place}`);
if (process.env.GITHUB_ACTIONS) late.forEach(warn);
process.exit(code);
