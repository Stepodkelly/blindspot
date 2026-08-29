import { createServer } from 'node:http';
import { fetchPage } from '../../packages/intake/src/fetch.ts';

const server = createServer((_req, _res) => {
  // Captive-portal / hostile Wi-Fi simulation: accept the connection and never
  // produce response headers.
});

async function main() {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No probe port');

  try {
    await fetchPage(`http://127.0.0.1:${address.port}/never-responds`, {
      snapshotsDir: new URL('./snapshots', import.meta.url).pathname,
    });
  } catch (error) {
    process.stdout.write(`bounded-error:${String(error)}\n`);
  } finally {
    server.close();
  }
}

void main();
