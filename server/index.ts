import 'dotenv/config';
import { createApp } from './app.js';
import {
  getBindHost,
  getPort,
  isProtectUserWritesEnabled,
  isPublicPrivateFieldsEnabled,
  parseTrustProxy,
  validateStartupSecrets,
} from './config.js';
import { initDatabase } from './db/index.js';

const secretCheck = validateStartupSecrets();
if (!secretCheck.ok) {
  console.error('[ShelfScale] Refusing to start due to insecure or missing secrets:');
  for (const msg of secretCheck.errors) {
    console.error(`  - ${msg}`);
  }
  console.error('Update your .env file (see .env.example) and restart the server.');
  process.exit(1);
}

const PORT = getPort();
const HOST = getBindHost();

const db = initDatabase();
const app = createApp(db);

const server = app.listen(PORT, HOST, () => {
  console.log(
    `[ShelfScale] Server listening on http://${HOST}:${PORT} ` +
      `(PROTECT_USER_WRITES=${isProtectUserWritesEnabled()}, ` +
      `PUBLIC_PRIVATE_FIELDS=${isPublicPrivateFieldsEnabled()}, ` +
      `TRUST_PROXY=${String(parseTrustProxy())})`
  );
});

function shutdown(signal: string): void {
  console.log(`[ShelfScale] Received ${signal}, shutting down cleanly...`);
  server.close(() => {
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
