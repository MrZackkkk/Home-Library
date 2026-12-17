import 'dotenv/config';
import { createApp } from './app.js';
import { getAdminPassword, isProtectUserWritesEnabled } from './auth.js';
import { initDatabase } from './db.js';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const db = initDatabase();
const app = createApp(db);

if (!getAdminPassword()) {
  console.warn(
    '[Auth] WARNING: ADMIN_PASSWORD is empty. Set ADMIN_PASSWORD in .env to enable /admin login.'
  );
}

const server = app.listen(PORT, HOST, () => {
  console.log(
    `[ShelfScale] Server listening on http://${HOST}:${PORT} (PROTECT_USER_WRITES=${isProtectUserWritesEnabled()})`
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
