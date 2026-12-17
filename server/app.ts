import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import type Database from 'better-sqlite3';
import { BOOK_LIMITS } from '../src/shared/validation.js';
import {
  SESSION_COOKIE_NAME,
  clearSessionCookie,
  createLoginRateLimiter,
  createRequireAdmin,
  createRequireUserWriteAuth,
  createSessionToken,
  isRequestAuthenticated,
  requireSameOriginCsrf,
  revokeSessionToken,
  setSessionCookie,
  verifyAdminPassword,
} from './auth.js';
import {
  getAdminPassword,
  isProtectUserWritesEnabled,
  isPublicPrivateFieldsEnabled,
  parseTrustProxy,
} from './config.js';
import {
  RevisionConflictError,
  createBook,
  createNote,
  deleteNote,
  exportFullBackup,
  getDeletedBooks,
  getFullLibrary,
  importFullBackup,
  purgeBook,
  replaceShelfPlacements,
  replaceShelves,
  restoreBook,
  setBookPlacement,
  softDeleteBook,
  updateBookCatalog,
  updateBookLoan,
  updateBookReading,
  updateNote,
  type ShelfPlacementsUpdate,
} from './db/index.js';

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ');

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

  if (!title || title.length > BOOK_LIMITS.titleMaxLength) {
    return {
      ok: false,
      error: `Title must be between ${BOOK_LIMITS.titleMinLength} and ${BOOK_LIMITS.titleMaxLength} characters`,
    };
  }
  if (
    !Number.isFinite(height) ||
    height < BOOK_LIMITS.heightMinCm ||
    height > BOOK_LIMITS.heightMaxCm
  ) {
    return {
      ok: false,
      error: `Height must be between ${BOOK_LIMITS.heightMinCm} and ${BOOK_LIMITS.heightMaxCm} cm`,
    };
  }
  if (
    !Number.isFinite(width) ||
    width < BOOK_LIMITS.widthMinCm ||
    width > BOOK_LIMITS.widthMaxCm
  ) {
    return {
      ok: false,
      error: `Width must be between ${BOOK_LIMITS.widthMinCm} and ${BOOK_LIMITS.widthMaxCm} cm`,
    };
  }
  if (
    !Number.isFinite(depth) ||
    depth < BOOK_LIMITS.depthMinCm ||
    depth > BOOK_LIMITS.depthMaxCm
  ) {
    return {
      ok: false,
      error: `Depth must be between ${BOOK_LIMITS.depthMinCm} and ${BOOK_LIMITS.depthMaxCm} cm`,
    };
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

function extractBaseRevision(req: Request): number | null {
  const headerVal = req.get('x-base-revision');
  const bodyVal = req.body && typeof req.body === 'object' ? req.body.baseRevision : undefined;
  const queryVal = typeof req.query.baseRevision === 'string' ? req.query.baseRevision : undefined;

  const raw = bodyVal ?? headerVal ?? queryVal;
  if (raw === undefined || raw === null || raw === '') return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function extractAffectedShelves(body: unknown): ShelfPlacementsUpdate[] | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const rec = body as Record<string, unknown>;
  if (!Array.isArray(rec.affectedShelves)) return undefined;
  return rec.affectedShelves as ShelfPlacementsUpdate[];
}

function handleAdminMutationError(res: Response, err: unknown): void {
  if (err instanceof RevisionConflictError) {
    res.status(409).json({
      error: err.message,
      code: err.code,
      currentRevision: err.currentRevision,
      currentLayoutRevision: err.currentRevision,
      expectedRevision: err.expectedRevision,
    });
    return;
  }
  res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
}

export interface CreateAppOptions {
  distDir?: string;
  trustProxy?: boolean | number | string;
  loginRateLimitMax?: number;
  loginRateLimitWindowMs?: number;
  loginRateLimitMaxEntries?: number;
}

export function createApp(db: Database.Database, options?: CreateAppOptions): Express {
  const app = express();

  const trustProxySetting =
    options?.trustProxy !== undefined ? options.trustProxy : parseTrustProxy();
  app.set('trust proxy', trustProxySetting);
  app.disable('x-powered-by');

  const loginRateLimiter = createLoginRateLimiter({
    maxAttempts: options?.loginRateLimitMax,
    windowMs: options?.loginRateLimitWindowMs,
    maxEntries: options?.loginRateLimitMaxEntries,
  });

  const requireAdmin = createRequireAdmin(db);
  const requireUserWriteAuth = createRequireUserWriteAuth(db);

  // Tight 100kb global JSON body limit; 5mb applied exclusively to POST /api/admin/import
  const standardJsonParser = express.json({ limit: '100kb' });
  const importJsonParser = express.json({ limit: '5mb' });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'POST' && req.path === '/api/admin/import') {
      importJsonParser(req, res, next);
    } else {
      standardJsonParser(req, res, next);
    }
  });
  app.use(cookieParser());

  // Security headers (including strict CSP)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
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
      authenticated: isRequestAuthenticated(req, db),
      protectUserWrites: isProtectUserWritesEnabled(),
      publicPrivateFields: isPublicPrivateFieldsEnabled(),
      adminPasswordConfigured: getAdminPassword().length > 0,
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const limit = loginRateLimiter.check(clientIp);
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

    loginRateLimiter.reset(clientIp);
    const token = createSessionToken();
    setSessionCookie(req, res, token);
    res.json({ ok: true, authenticated: true });
  });

  app.post('/api/auth/logout', requireSameOriginCsrf, (req: Request, res: Response) => {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    revokeSessionToken(token, db);
    clearSessionCookie(req, res);
    res.json({ ok: true, authenticated: false });
  });

  // ===== Library Read Endpoint (Private fields stripped for unauthenticated callers by default) =====
  app.get('/api/library', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const includePrivateFields =
      isRequestAuthenticated(req, db) || isPublicPrivateFieldsEnabled();
    res.json(getFullLibrary(db, { includePrivateFields }));
  });

  // ===== Reader Write Endpoints (Fail-closed by default via PROTECT_USER_WRITES=true) =====
  app.patch('/api/books/:id/reading', requireUserWriteAuth, (req: Request, res: Response) => {
    try {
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
      res.json({
        ...updated.book,
        revision: updated.revision,
        layoutRevision: updated.layoutRevision,
        metadataRevision: updated.metadataRevision,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/books/:id/loan', requireUserWriteAuth, (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const updated = updateBookLoan(db, req.params.id, {
        loaned_to: body.loaned_to,
        loaned_at: body.loaned_at,
      });
      if (!updated) {
        res.status(404).json({ error: 'Book not found' });
        return;
      }
      res.json({
        ...updated.book,
        revision: updated.revision,
        layoutRevision: updated.layoutRevision,
        metadataRevision: updated.metadataRevision,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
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
      res.status(201).json({
        ...created.note,
        revision: created.revision,
        layoutRevision: created.layoutRevision,
        metadataRevision: created.metadataRevision,
      });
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
      res.json({
        ...updated.note,
        revision: updated.revision,
        layoutRevision: updated.layoutRevision,
        metadataRevision: updated.metadataRevision,
      });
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
    res.json(deleted);
  });

  // ===== Strict Granular Admin API (/api/admin/*) =====
  const adminRouter = express.Router();
  adminRouter.use(requireAdmin);

  adminRouter.get('/trash', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ books: getDeletedBooks(db) });
  });

  adminRouter.post('/books', (req: Request, res: Response) => {
    const baseRevision = extractBaseRevision(req);
    if (baseRevision === null) {
      res.status(400).json({ error: 'baseRevision is required' });
      return;
    }
    const check = validateBookDimensions(req.body ?? {});
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    try {
      const created = createBook(db, check.data, baseRevision);
      res.status(201).json(created);
    } catch (err) {
      handleAdminMutationError(res, err);
    }
  });

  adminRouter.put('/books/:id', (req: Request, res: Response) => {
    const baseRevision = extractBaseRevision(req);
    if (baseRevision === null) {
      res.status(400).json({ error: 'baseRevision is required' });
      return;
    }
    const check = validateBookDimensions(req.body ?? {});
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }
    try {
      const updated = updateBookCatalog(
        db,
        req.params.id,
        check.data,
        baseRevision,
        extractAffectedShelves(req.body)
      );
      if (!updated) {
        res.status(404).json({ error: 'Book not found' });
        return;
      }
      res.json(updated);
    } catch (err) {
      handleAdminMutationError(res, err);
    }
  });

  adminRouter.delete('/books/:id', (req: Request, res: Response) => {
    const baseRevision = extractBaseRevision(req);
    if (baseRevision === null) {
      res.status(400).json({ error: 'baseRevision is required' });
      return;
    }
    const permanent = req.query.permanent === 'true';
    try {
      const result = permanent
        ? purgeBook(db, req.params.id, baseRevision)
        : softDeleteBook(
            db,
            req.params.id,
            baseRevision,
            extractAffectedShelves(req.body)
          );
      if (!result) {
        res.status(404).json({ error: 'Book not found' });
        return;
      }
      res.json(result);
    } catch (err) {
      handleAdminMutationError(res, err);
    }
  });

  adminRouter.post('/books/:id/restore', (req: Request, res: Response) => {
    const baseRevision = extractBaseRevision(req);
    if (baseRevision === null) {
      res.status(400).json({ error: 'baseRevision is required' });
      return;
    }
    try {
      const body = req.body ?? {};
      const restored = restoreBook(db, req.params.id, baseRevision, {
        placement: body.placement,
        affectedShelves: extractAffectedShelves(body),
      });
      if (!restored) {
        res.status(404).json({ error: 'Book not found' });
        return;
      }
      res.json(restored);
    } catch (err) {
      handleAdminMutationError(res, err);
    }
  });

  adminRouter.put('/books/:id/placement', (req: Request, res: Response) => {
    const baseRevision = extractBaseRevision(req);
    if (baseRevision === null) {
      res.status(400).json({ error: 'baseRevision is required' });
      return;
    }
    try {
      const body = req.body ?? {};
      const updated = setBookPlacement(db, req.params.id, baseRevision, {
        placement: body.placement ?? null,
        affectedShelves: extractAffectedShelves(body),
      });
      if (!updated) {
        res.status(404).json({ error: 'Book not found' });
        return;
      }
      res.json({ ok: true, ...updated });
    } catch (err) {
      handleAdminMutationError(res, err);
    }
  });

  adminRouter.put('/shelves', (req: Request, res: Response) => {
    const baseRevision = extractBaseRevision(req);
    if (baseRevision === null) {
      res.status(400).json({ error: 'baseRevision is required' });
      return;
    }
    const rawShelves = req.body?.shelves;
    const rawPlacements = Array.isArray(req.body?.placements) ? req.body.placements : undefined;
    if (!Array.isArray(rawShelves)) {
      res.status(400).json({ error: 'Expected shelves array' });
      return;
    }
    try {
      const result = replaceShelves(db, rawShelves, baseRevision, rawPlacements);
      res.json({ ok: true, ...result });
    } catch (err) {
      handleAdminMutationError(res, err);
    }
  });

  adminRouter.put('/shelves/:id/placements', (req: Request, res: Response) => {
    const baseRevision = extractBaseRevision(req);
    if (baseRevision === null) {
      res.status(400).json({ error: 'baseRevision is required' });
      return;
    }
    const rawPlacements = req.body?.placements;
    if (!Array.isArray(rawPlacements)) {
      res.status(400).json({ error: 'Expected placements array' });
      return;
    }
    try {
      const updated = replaceShelfPlacements(db, req.params.id, rawPlacements, baseRevision);
      if (!updated) {
        res.status(404).json({ error: 'Shelf not found' });
        return;
      }
      res.json({ ok: true, ...updated });
    } catch (err) {
      handleAdminMutationError(res, err);
    }
  });

  adminRouter.get('/export', (_req: Request, res: Response) => {
    const backup = exportFullBackup(db);
    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="shelfscale-backup-${dateTag}.json"`
    );
    res.send(JSON.stringify(backup, null, 2) + '\n');
  });

  adminRouter.post('/import', (req: Request, res: Response) => {
    const baseRevision = extractBaseRevision(req);
    if (baseRevision === null) {
      res.status(400).json({ error: 'baseRevision is required' });
      return;
    }
    const backupPayload =
      req.body && typeof req.body === 'object' && 'backup' in req.body
        ? req.body.backup
        : req.body;
    try {
      const result = importFullBackup(db, backupPayload, { baseRevision });
      res.json({
        ok: true,
        shelvesCount: result.shelvesCount,
        booksCount: result.booksCount,
        placementsCount: result.placementsCount,
        notesCount: result.notesCount,
        library: result.library,
      });
    } catch (err) {
      handleAdminMutationError(res, err);
    }
  });

  app.use('/api/admin', adminRouter);

  // Reject any unmatched /api/* route with JSON 404
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Clean JSON error handler for body-parser limits / malformed JSON
  app.use(
    (
      err: { status?: number; type?: string; message?: string },
      _req: Request,
      res: Response,
      next: NextFunction
    ) => {
      if (err?.type === 'entity.too.large' || err?.status === 413) {
        res.status(413).json({ error: 'Request body too large' });
        return;
      }
      if (err?.type === 'entity.parse.failed' || err?.status === 400) {
        res.status(400).json({ error: 'Invalid JSON request body' });
        return;
      }
      next(err);
    }
  );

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

    // SPA fallback for / and /admin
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
