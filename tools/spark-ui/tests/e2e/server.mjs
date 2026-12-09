// Test server: serves the built UI under /next/, as the Spark Edge manager does, and a small stand-in for /api/application.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../../dist', import.meta.url)));
const prototype = fileURLToPath(new URL('../../../../docs/ui-prototype/index.html', import.meta.url));
const port = Number(process.env.SPARK_UI_TEST_PORT ?? 4179);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png' };

// The settings the test can change. POST /api/test/reset puts them back.
let application = { revision: 1, locale: 'he' };

function send(res, status, body, type = 'application/json') {
	res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
	res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function readBody(req) {
	const chunks = [];
	for await (const chunk of req) chunks.push(chunk);
	return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

createServer(async (req, res) => {
	const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
	if (url.pathname === '/api/application' && req.method === 'GET') return send(res, 200, application);
	if (url.pathname === '/api/application' && req.method === 'POST') {
		const patch = await readBody(req);
		if (patch.revision !== application.revision) return send(res, 409, { error: 'The settings changed in another window.' });
		if (patch.locale !== 'he' && patch.locale !== 'en') return send(res, 400, { error: 'Unknown locale.' });
		application = { revision: application.revision + 1, locale: patch.locale };
		return send(res, 200, application);
	}
	if (url.pathname === '/api/test/state') return send(res, 200, application);
	if (url.pathname === '/api/test/bump' && req.method === 'POST') {
		application = { ...application, revision: application.revision + 1 };
		return send(res, 200, application);
	}
	if (url.pathname === '/api/test/reset' && req.method === 'POST') {
		application = { revision: 1, locale: 'he' };
		return send(res, 200, application);
	}
	// The approved prototype, for the style comparison tests.
	if (url.pathname === '/prototype/') return send(res, 200, await readFile(prototype), types['.html']);
	if (url.pathname === '/next') {
		res.writeHead(308, { Location: '/next/' });
		return res.end();
	}
	if (!url.pathname.startsWith('/next/')) return send(res, 404, 'Not found', 'text/plain');
	const relative = decodeURIComponent(url.pathname.slice('/next/'.length)) || 'index.html';
	const file = normalize(join(root, relative));
	if (!file.startsWith(root + sep)) return send(res, 403, 'Forbidden', 'text/plain');
	try {
		return send(res, 200, await readFile(file), types[extname(file)] ?? 'application/octet-stream');
	} catch {
		return send(res, 200, await readFile(join(root, 'index.html')), types['.html']);
	}
}).listen(port, '127.0.0.1', () => console.log(`spark-ui test server on http://127.0.0.1:${port}/next/`));
