/**
 * Streamable-HTTP MCP front door for TrueForge (and any remote MCP client).
 *
 * Stdio remains the default in server.ts. This process exists because TrueForge's
 * connector form requires a URL.
 *
 *   BLINDSPOT_MCP_PORT=8788 node packages/envlab/dist/http-mcp.js
 *   URL: http://127.0.0.1:8788/mcp
 *   Auth: none
 */

import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createServer as createMcp } from './server.js';

const PORT = Number(process.env.BLINDSPOT_MCP_PORT ?? '8784');
const HOST = process.env.BLINDSPOT_MCP_HOST ?? '127.0.0.1';

const sessions = new Map<string, StreamableHTTPServerTransport>();

function setCors(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Accept, mcp-session-id, mcp-protocol-version',
  );
  res.setHeader('Access-Control-Expose-Headers', 'mcp-session-id');
  // Chrome treats localhost:8790 → 127.0.0.1:8786 as a private-network hop.
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

async function dispatch(req: IncomingMessage, res: ServerResponse): Promise<void> {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const path = new URL(req.url ?? '/', `http://${HOST}:${PORT}`).pathname;
  if (path !== '/mcp' && path !== '/') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not_found', detail: 'MCP is at POST/GET /mcp' }));
    return;
  }

  // TrueForge probes the URL with a bare GET before speaking MCP.
  if (req.method === 'GET' && !req.headers['mcp-session-id']) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        server: 'blindspot-envlab',
        transport: 'streamable-http',
        mcp: '/mcp',
      }),
    );
    return;
  }

  const sessionIdHeader = req.headers['mcp-session-id'];
  const sessionId = typeof sessionIdHeader === 'string' ? sessionIdHeader : undefined;
  let transport = sessionId ? sessions.get(sessionId) : undefined;

  if (!transport) {
    const created = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (id) => {
        sessions.set(id, created);
      },
      onsessionclosed: (id) => {
        sessions.delete(id);
      },
    });
    transport = created;
    const mcp = createMcp();
    await mcp.connect(transport);
  }

  await transport.handleRequest(req, res);
}

const http = createServer((req, res) => {
  void dispatch(req, res).catch((err) => {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
    }
    const detail = err instanceof Error ? err.message : String(err);
    res.end(JSON.stringify({ error: 'mcp_error', detail }));
  });
});

http.listen(PORT, HOST, () => {
  console.error(`blindspot MCP (streamable HTTP) at http://${HOST}:${PORT}/mcp`);
  console.error('TrueForge: Auth type = None');
});
