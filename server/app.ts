import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type Express, type Request, type Response } from 'express';
import type Database from 'better-sqlite3';
import {
  SESSION_COOKIE_NAME,
  checkLoginRateLimit,
  clearSessionCookie,
  createSessionToken,
  getAdminPassword,
  isProtectUserWritesEnabled,
  isRequestAuthenticated,
  requireAdmin,
  requireUserWriteAuth,
  resetLoginRateLimit,
  revokeSessionToken,
  setSessionCookie,
  verifyAdminPassword,
} from './auth.js';
import {
  createBook,
  createNote,
  deleteBook,
  deleteNote,
  exportFullBackup,
  getAllBooks,
  getAllNotes,
  getAllPlacements,
  getAllShelves,
  getBookById,
  getFullLibrary,
  importFullBackup,
  replacePlacements,
  replaceShelves,
  searchLibrary,
  syncAdminState,
  updateBookCatalog,
  updateBookLoan,
  updateBookReading,
  updateNote,
} from './db.js';

function validateBookDimensions(body: Record<string, unknown>):
  | {
      ok: true;
      data: {
        id?: string;
        title: string;
        color: string;
        height: number;
        width: number;
        depth: number;
      };
    }
  | { ok: false; error: string } {
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const height = Number(body.height);
  const width = Number(body.width);
  const depth = Number(body.depth);
  const color = typeof body.color === 'string' ? body.color : '#3A4E8C';

  if (!title || title.length > 200) {
    return { ok: false, error: 'Title must be between 1 and 200 characters' };
  }
  if (!Number.isFinite(height) || height <= 0 || height > 120) {
    return { ok: false, error: 'Height must be between 0.1 and 120 cm' };
  }
  if (!Number.isFinite(width) || width <= 0 || width > 60) {
    return { ok: false, error: 'Width must be between 0.1 and 60 cm' };
  }
  if (!Number.isFinite(depth) || depth <= 0 || depth > 100) {
    return { ok: false, error: 'Depth must be between 0.1 and 100 cm' };
  }

  return {
    ok: true,
    data: {
      id: typeof body.id === 'string' ? body.id : undefined,
      title,
      color,
      height: Math.round(height * 100) / 100,
      width: Math.round(width * 100) / 100,
      depth: Math.round(depth * 100) / 100,
    },
  };
}

export function createApp(db: Database.Database, options?: { distDir?: string }): Express {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(express.json({ limit: '5mb' }));
  app.use(cookieParser());

  // Basic security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  // ===== Health Check =====
  app.get('/api/health', (_req: Request, res: Response) => {
    try {
      db.prepare('SELECT 1').get();
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        status: 'ok',
        db: 'connected',
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({ status: 'error', error: String(err) });
    }
  });

  // ===== Auth Endpoints =====
  app.get('/api/auth/me', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      authenticated: isRequestAuthenticated(req),
      protectUserWrites: isProtectUserWritesEnabled(),
      adminPasswordConfigured: getAdminPassword().length > 0,
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const limit = checkLoginRateLimit(ip);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Too many login attempts. Try again in ${limit.retryAfterSec}s.`,
      });
      return;
    }

    if (!getAdminPassword()) {
      res.status(503).json({
        error: 'ADMIN_PASSWORD is not configured on the server.',
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!verifyAdminPassword(password)) {
      res.status(401).json({ error: 'Invalid password' });
      return;
    }

    resetLoginRateLimit(ip);
    const token = createSessionToken();
    setSessionCookie(req, res, token);
    res.json({ ok: true, authenticated: true });
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    revokeSessionToken(token);
    clearSessionCookie(req, res);
    res.json({ ok: true, authenticated: false });
  });

  // ===== Public Reader GET Endpoints =====
  app.get('/api/library', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getFullLibrary(db));
  });

  app.get('/api/shelves', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getAllShelves(db));
  });

  app.get('/api/books', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    let books = getAllBooks(db);
    const placements = getAllPlacements(db);
    const notes = getAllNotes(db);

    const placementByBook = new Map(placements.map((p) => [p.bookId, p]));
    const noteCountByBook = new Map<string, number>();
    for (const n of notes) {
      noteCountByBook.set(n.book_id, (noteCountByBook.get(n.book_id) ?? 0) + 1);
    }

    const shelfId = typeof req.query.shelfId === 'string' ? req.query.shelfId.trim() : '';
    const status = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const hasNotes = req.query.hasNotes === 'true';
    const loaned = req.query.loaned === 'true';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    if (shelfId) {
      if (shelfId === 'unplaced') {
        books = books.filter((b) => !placementByBook.has(b.id));
      } else {
        books = books.filter((b) => placementByBook.get(b.id)?.shelfId === shelfId);
      }
    }
    if (status === 'unread' || status === 'reading' || status === 'finished') {
      books = books.filter((b) => b.reading_status === status);
    }
    if (hasNotes) {
      books = books.filter((b) => (noteCountByBook.get(b.id) ?? 0) > 0);
    }
    if (loaned) {
      books = books.filter((b) => Boolean(b.loaned_to));
    }
    if (q) {
      const matchedIds = new Set(searchLibrary(db, q).map((m) => m.bookId));
      books = books.filter((b) => matchedIds.has(b.id));
    }

    res.json(books);
  });

  app.get('/api/books/:id', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const book = getBookById(db, req.params.id);
    if (!book) {
      res.status(404).json({ error: 'Book not found' });
      return;
    }
    const placement = getAllPlacements(db).find((p) => p.bookId === book.id) ?? null;
    const notes = getAllNotes(db, book.id);
    res.json({ book, placement, notes });
  });

  app.get('/api/placements', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(getAllPlacements(db));
  });

  app.get('/api/notes', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const bookId = typeof req.query.bookId === 'string' ? req.query.bookId : undefined;
    res.json(getAllNotes(db, bookId));
  });

  app.get('/api/search', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json({
      query: q,
      matches: searchLibrary(db, q),
    });
  });

  // ===== Reader Write Endpoints (guarded by PROTECT_USER_WRITES when enabled) =====
  app.patch('/api/books/:id/reading', requireUserWriteAuth, (req: Request, res: Response) => {
    const body = req.body ?? {};
    const updated = updateBookReading(db, req.params.id, {
      reading_status: body.reading_status,
      started_at: body.started_at,
      finished_at: body.finished_at,
    });
    if (!updated) {
      res.status(404).json({ error: 'Book not found' });
      return;
    }
    res.json(updated);
  });

  app.patch('/api/books/:id/loan', requireUserWriteAuth, (req: Request, res: Response) => {
    const body = req.body ?? {};
    const updated = updateBookLoan(db, req.params.id, {
      loaned_to: body.loaned_to,
      loaned_at: body.loaned_at,
    });
    if (!updated) {
      res.status(404).json({ error: 'Book not found' });
      return;
    }
    res.json(updated);
  });

  app.post('/api/books/:id/notes', requireUserWriteAuth, (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const created = createNote(db, req.params.id, {
        type: body.type,
        content: body.content,
        page_number: body.page_number,
      });
      if (!created) {
        res.status(404).json({ error: 'Book not found' });
        return;
      }
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/notes/:id', requireUserWriteAuth, (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const updated = updateNote(db, req.params.id, {
        type: body.type,
        content: body.content,
        page_number: body.page_number,
      });
      if (!updated) {
        res.status(404).json({ error: 'Note not found' });
        return;
      }
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/notes/:id', requireUserWriteAuth, (req: Request, res: Response) => {
    const deleted = deleteNote(db, req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Note not found' });
      return;
    }
    res.json({ ok: true, id: req.params.id });
  });

  // ===== Strict Admin API (/api/admin/*) =====
  const adminRouter = express.Router();
  adminRouter.use(requireAdmin);

  adminRouter.post('/books', (req: Request, res: Response) => {
    const check = validateBookDimensions(req.body ?? {});
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    try {
      const created = createBook(db, check.data);
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  adminRouter.put('/books/:id', (req: Request, res: Response) => {
    const check = validateBookDimensions(req.body ?? {});
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    const updated = updateBookCatalog(db, req.params.id, check.data);
    if (!updated) {
      res.status(404).json({ error: 'Book not found' });
      return;
    }
    res.json(updated);
  });

  adminRouter.delete('/books/:id', (req: Request, res: Response) => {
    const deleted = deleteBook(db, req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Book not found' });
      return;
    }
    res.json({ ok: true, id: req.params.id });
  });

  adminRouter.put('/placements', (req: Request, res: Response) => {
    const rawPlacements = Array.isArray(req.body) ? req.body : req.body?.placements;
    if (!Array.isArray(rawPlacements)) {
      res.status(400).json({ error: 'Expected placements array' });
      return;
    }
    const placements = replacePlacements(db, rawPlacements);
    res.json({ ok: true, placements });
  });

  adminRouter.put('/shelves', (req: Request, res: Response) => {
    const rawShelves = Array.isArray(req.body) ? req.body : req.body?.shelves;
    const rawPlacements = Array.isArray(req.body?.placements) ? req.body.placements : undefined;
    if (!Array.isArray(rawShelves)) {
      res.status(400).json({ error: 'Expected shelves array' });
      return;
    }
    try {
      const result = replaceShelves(db, rawShelves, rawPlacements);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  adminRouter.put('/state', (req: Request, res: Response) => {
    const body = req.body ?? {};
    if (!Array.isArray(body.shelves) || !Array.isArray(body.books) || !Array.isArray(body.placements)) {
      res.status(400).json({ error: 'Expected shelves, books, and placements arrays' });
      return;
    }
    try {
      const library = syncAdminState(db, {
        shelves: body.shelves,
        books: body.books,
        placements: body.placements,
      });
      res.json({ ok: true, savedAt: new Date().toISOString(), library });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  adminRouter.get('/export', (_req: Request, res: Response) => {
    const backup = exportFullBackup(db);
    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="shelfscale-backup-${dateTag}.json"`);
    res.send(JSON.stringify(backup, null, 2) + '\n');
  });

  adminRouter.post('/import', (req: Request, res: Response) => {
    try {
      const result = importFullBackup(db, req.body);
      res.json({
        ok: true,
        shelvesCount: result.shelvesCount,
        booksCount: result.booksCount,
        placementsCount: result.placementsCount,
        notesCount: result.notesCount,
        library: result.library,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.use('/api/admin', adminRouter);

  // Reject any unmatched /api/* route with JSON 404
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // ===== Static Frontend Serving (Production Build) =====
  const distDir = options?.distDir ?? path.resolve(process.cwd(), 'dist');
  const indexHtmlPath = path.join(distDir, 'index.html');

  if (fs.existsSync(distDir)) {
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );

    // SPA fallback for / and /admin (and any client route)
    app.get('*', (_req: Request, res: Response) => {
      if (fs.existsSync(indexHtmlPath)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexHtmlPath);
      } else {
        res.status(404).send('Frontend build not found. Run `npm run build` first.');
      }
    });
  }

  return app;
}
