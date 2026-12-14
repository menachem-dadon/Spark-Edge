// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// An MCP server made with the official library, so the client of the manager is tested against code that is not ours.
// node mcp-sdk-server.mjs <folder of @modelcontextprotocol/sdk> stdio|http|sse
// For http and sse it prints its port.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [sdk, mode] = process.argv.slice(2);
const load = (path) => import(pathToFileURL(join(sdk, 'dist/esm/server', path)).href);
const { z } = createRequire(join(sdk, 'package.json'))('zod');
const { McpServer, ResourceTemplate } = await load('mcp.js');

function makeServer() {
	const server = new McpServer({ name: 'sdk-server', version: '2.0.0' });
	server.registerTool(
		'add',
		{ title: 'Add', description: 'Adds two numbers', inputSchema: { a: z.number(), b: z.number() }, annotations: { readOnlyHint: true } },
		async ({ a, b }) => ({ content: [{ type: 'text', text: String(a + b) }] })
	);
	server.registerTool('wait', { description: 'Waits', inputSchema: {} }, async (_, { signal }) => {
		await new Promise((resolve) => {
			const timer = setTimeout(resolve, 20000);
			signal.addEventListener('abort', () => (clearTimeout(timer), resolve()));
		});
		return { content: [{ type: 'text', text: 'done' }] };
	});
	server.registerTool('more', { description: 'Adds a tool', inputSchema: {} }, async () => {
		server.registerTool('later', { description: 'Came later', inputSchema: {} }, async () => ({ content: [{ type: 'text', text: 'late' }] }));
		return { content: [{ type: 'text', text: 'added' }] };
	});
	server.registerResource('greeting', 'hello://world', { mimeType: 'text/plain' }, async (uri) => ({ contents: [{ uri: uri.href, text: 'hello' }] }));
	server.registerResource('user', new ResourceTemplate('user://{name}', { list: undefined }), {}, async (uri, { name }) => ({ contents: [{ uri: uri.href, text: `user ${name}` }] }));
	server.registerPrompt('review', { argsSchema: { code: z.string() } }, ({ code }) => ({ messages: [{ role: 'user', content: { type: 'text', text: `Review ${code}` } }] }));
	return server;
}

if (mode === 'stdio') {
	const { StdioServerTransport } = await load('stdio.js');
	await makeServer().connect(new StdioServerTransport());
} else {
	const sessions = new Map();
	const { StreamableHTTPServerTransport } = await load('streamableHttp.js');
	const { SSEServerTransport } = await load('sse.js');
	const web = createServer(async (request, response) => {
		const url = new URL(request.url, 'http://localhost');
		if (mode === 'sse') {
			if (request.method === 'GET' && url.pathname === '/mcp') {
				const transport = new SSEServerTransport('/messages', response);
				sessions.set(transport.sessionId, transport);
				await makeServer().connect(transport);
			} else if (request.method === 'POST' && url.pathname === '/messages') {
				await sessions.get(url.searchParams.get('sessionId')).handlePostMessage(request, response);
			} else response.writeHead(404).end();
			return;
		}
		const known = sessions.get(request.headers['mcp-session-id']);
		if (known) return void (await known.handleRequest(request, response));
		const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: randomUUID, onsessioninitialized: (id) => void sessions.set(id, transport) });
		await makeServer().connect(transport);
		await transport.handleRequest(request, response);
	});
	web.listen(0, '127.0.0.1', () => console.log(web.address().port));
}
