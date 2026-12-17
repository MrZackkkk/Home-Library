import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const DATA_DIR = path.resolve(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'library.json');

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function attachLibraryMiddleware(middlewares: {
  use: (
    route: string,
    handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void
  ) => void;
}) {
  middlewares.use('/api/library', async (req, res, next) => {
    if (req.method === 'GET') {
      try {
        if (!fs.existsSync(DATA_FILE)) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Library file not found' }));
          return;
        }
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-store');
        res.end(raw);
      } catch (err) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: String(err) }));
      }
      return;
    }

    if (req.method === 'PUT' || req.method === 'POST') {
      try {
        const body = await readRequestBody(req);
        const parsed = JSON.parse(body);
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.shelves) || !Array.isArray(parsed.books)) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'Invalid library payload' }));
          return;
        }
        fs.mkdirSync(DATA_DIR, { recursive: true });
        const formatted = JSON.stringify(parsed, null, 2) + '\n';
        const tempFile = DATA_FILE + '.tmp';
        fs.writeFileSync(tempFile, formatted, 'utf8');
        fs.renameSync(tempFile, DATA_FILE);

        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ ok: true, savedAt: new Date().toISOString() }));
      } catch (err) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: String(err) }));
      }
      return;
    }

    next();
  });
}

function libraryJsonPlugin(): Plugin {
  return {
    name: 'library-json-persistence',
    configureServer(server) {
      attachLibraryMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachLibraryMiddleware(server.middlewares);
    },
  };
}

export default defineConfig({
  plugins: [react(), libraryJsonPlugin()],
  server: {
    port: 5173,
    watch: {
      // Avoid Vite triggering a full-page HMR reload when data/library.json is saved
      ignored: ['**/data/library.json', '**/data/library.json.tmp'],
    },
  },
});
