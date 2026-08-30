/**
 * Blindspot HTTP API — browser-facing bridge to envlab (+ optional intake).
 *
 *   GET  /api/health
 *   GET  /api/axes
 *   GET  /api/repros
 *   POST /api/intake
 *   POST /api/matrix
 *   POST /api/finding
 */

import { createHttpServer } from './http.js';

const DEFAULT_PORT = 8787;

function listenPort(): number {
  const raw = process.env.BLINDSPOT_HTTP_PORT ?? process.env.PORT ?? String(DEFAULT_PORT);
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_PORT;
}

const port = listenPort();
const server = createHttpServer();

server.listen(port, '127.0.0.1', () => {
  console.log(`blindspot-http listening on http://127.0.0.1:${port}`);
  console.log(`CORS origin: ${process.env.BLINDSPOT_UI_ORIGIN ?? 'http://localhost:5173-5180'}`);
});

function shutdown(signal: string): void {
  console.log(`received ${signal}, shutting down`);
  server.close(() => process.exit(0));
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
