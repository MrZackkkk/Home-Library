import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONTENT_SECURITY_POLICY, createApp } from '../server/app.js';
import { createLoginRateLimiter } from '../server/auth.js';
import { parseTrustProxy, validateStartupSecrets } from '../server/config.js';
import { normalizeOptionalDate } from '../server/db/helpers.js';
import { initDatabase } from '../server/db/index.js';

const TEST_ADMIN_PASSWORD = 'StrongTestPassword!2026';
const TEST_SESSION_SECRET = '9f2c8d4e1a6b7c3f0e5d2a9b4c8e1f6a3d7b0c2e4f8a1b5c9d3e7f0a2b4c6d8e';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'shelfscale-test-'));
}

describe('ShelfScale Backend Security, Physics & Data-Safety Integration Tests', () => {
  let tmpDir: string;
  let dbPath: string;
  let savedEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    savedEnv = { ...process.env };
    tmpDir = makeTempDir();
    dbPath = path.join(tmpDir, 'library.db');
    process.env.ADMIN_PASSWORD = TEST_ADMIN_PASSWORD;
    process.env.SESSION_SECRET = TEST_SESSION_SECRET;
    delete process.env.PROTECT_USER_WRITES;
    delete process.env.PUBLIC_PRIVATE_FIELDS;
    delete process.env.TRUST_PROXY;
  });

  afterEach(() => {
    process.env = savedEnv;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function loginAgent(app: ReturnType<typeof createApp>) {
    const agent = request.agent(app);
    const res = await agent
      .post('/api/auth/login')
      .send({ password: TEST_ADMIN_PASSWORD })
      .expect(200);
    expect(res.body.authenticated).toBe(true);
    return agent;
  }

  it('1. Removes legacy state/trash endpoints and redirects /admin to unified / workspace', async () => {
    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, { distDir: path.join(tmpDir, 'no-dist') });
    const agent = await loginAgent(app);

    const created = await agent
      .post('/api/admin/books')
      .send({
        title: 'Real Library Book',
        color: '#3A4E8C',
        height: 21,
        width: 2.5,
        depth: 14,
      })
      .expect(201);
    expect(created.body.book.title).toBe('Real Library Book');
    expect(created.body.library.books).toHaveLength(1);
    expect(created.body.revision).toBeUndefined();
    expect(created.body.layoutRevision).toBeUndefined();

    // Removed legacy endpoints return 404
    await agent.put('/api/admin/state').send({ shelves: [], books: [], placements: [] }).expect(404);
    await agent.get('/api/admin/trash').expect(404);
    await agent.post(`/api/admin/books/${created.body.book.id}/restore`).send({}).expect(404);

    // /admin redirects to /
    const redirectRes = await request(app).get('/admin').expect(302);
    expect(redirectRes.headers.location).toBe('/');
    const nestedRedirect = await request(app).get('/admin/studio').expect(302);
    expect(nestedRedirect.headers.location).toBe('/');

    // Client workspace hook never falls back to sample/default books on fetch error
    const workspaceHookSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useLibraryWorkspace.ts'),
      'utf8'
    );
    expect(workspaceHookSrc).not.toContain('DEFAULT_LIBRARY_STATE');
    expect(workspaceHookSrc).toContain("setLoadState('error')");

    db.close();
  });

  it('2. Hard-deleting a book cascades placement and notes and settles stacked books via physics', async () => {
    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, { distDir: path.join(tmpDir, 'no-dist') });
    const agent = await loginAgent(app);

    // Create two books and stack Book B on top of Book A
    const bookA = (
      await agent
        .post('/api/admin/books')
        .send({ title: 'Bottom Book', color: '#2D6A74', height: 20, width: 3, depth: 14 })
        .expect(201)
    ).body.book;

    const bookB = (
      await agent
        .post('/api/admin/books')
        .send({ title: 'Top Book', color: '#C85A32', height: 18, width: 3, depth: 14 })
        .expect(201)
    ).body.book;

    await agent
      .put(`/api/admin/books/${bookA.id}/placement`)
      .send({
        placement: { shelfId: 'wall-shelf', x: 0, y: 0, orientation: 'horizontal' },
      })
      .expect(200);

    await agent
      .put(`/api/admin/books/${bookB.id}/placement`)
      .send({
        placement: { shelfId: 'wall-shelf', x: 1, y: 3, orientation: 'horizontal' },
      })
      .expect(200);

    // Add a note to Book A
    await agent
      .post(`/api/books/${bookA.id}/notes`)
      .send({ type: 'quote', content: 'Cascaded on delete', page_number: '12' })
      .expect(201);

    // Hard-delete Book A -> cascades its placement & note AND settles Book B down to y=0!
    const delRes = await agent.delete(`/api/admin/books/${bookA.id}`).expect(200);
    expect(delRes.body.ok).toBe(true);
    expect(delRes.body.library.books.map((b: { id: string }) => b.id)).toEqual([bookB.id]);
    expect(delRes.body.library.notes).toHaveLength(0);

    const bPlacement = delRes.body.library.placements.find(
      (p: { bookId: string }) => p.bookId === bookB.id
    );
    expect(bPlacement).toBeDefined();
    expect(bPlacement.y).toBe(0);

    // Confirm no rows remain in books or notes tables for bookA
    expect(db.prepare('SELECT COUNT(*) as c FROM books WHERE id = ?').get(bookA.id)).toEqual({
      c: 0,
    });
    expect(db.prepare('SELECT COUNT(*) as c FROM notes WHERE book_id = ?').get(bookA.id)).toEqual({
      c: 0,
    });

    db.close();
  });

  it('3. Server acts as single source of truth for physics settling on placement, resize, and shelf edits', async () => {
    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, { distDir: path.join(tmpDir, 'no-dist') });
    const agent = await loginAgent(app);

    const bookA = (
      await agent
        .post('/api/admin/books')
        .send({ title: 'Base Book', color: '#3A4E8C', height: 20, width: 3, depth: 14 })
        .expect(201)
    ).body.book;

    const bookB = (
      await agent
        .post('/api/admin/books')
        .send({ title: 'Stacked Book', color: '#6E3B4E', height: 18, width: 3, depth: 14 })
        .expect(201)
    ).body.book;

    await agent
      .put(`/api/admin/books/${bookA.id}/placement`)
      .send({ placement: { shelfId: 'wall-shelf', x: 0, y: 0, orientation: 'horizontal' } })
      .expect(200);

    await agent
      .put(`/api/admin/books/${bookB.id}/placement`)
      .send({ placement: { shelfId: 'wall-shelf', x: 1, y: 3, orientation: 'horizontal' } })
      .expect(200);

    // Unplace Book A with ONLY placement: null (no affectedShelves) -> server settles Book B to y=0
    const unplaceRes = await agent
      .put(`/api/admin/books/${bookA.id}/placement`)
      .send({ placement: null })
      .expect(200);
    expect(unplaceRes.body.library.placements).toHaveLength(1);
    expect(unplaceRes.body.library.placements[0]).toMatchObject({
      bookId: bookB.id,
      shelfId: 'wall-shelf',
      x: 1,
      y: 0,
    });

    // Resize Book B so it exceeds wall-shelf width (45cm) when horizontal (height=50cm) -> server evicts it
    const resizeRes = await agent
      .put(`/api/admin/books/${bookB.id}`)
      .send({ title: 'Oversized Folio', color: '#6E3B4E', height: 50, width: 3, depth: 14 })
      .expect(200);
    expect(resizeRes.body.evictedBookIds).toContain(bookB.id);
    expect(resizeRes.body.library.placements).toHaveLength(0);

    // Place Book A on a newly added 4th shelf, then remove that shelf -> Book A cleanly unplaced
    const initLib = (await agent.get('/api/library').expect(200)).body;
    const fourthShelf = {
      id: 'desk-shelf',
      name: 'Desk Shelf',
      type: 'rect',
      width: 30,
      height: 25,
      depth: 18,
    };
    const addShelfRes = await agent
      .put('/api/admin/shelves')
      .send({ shelves: [...initLib.shelves, fourthShelf] })
      .expect(200);
    expect(addShelfRes.body.shelves).toHaveLength(4);

    await agent
      .put(`/api/admin/books/${bookA.id}/placement`)
      .send({ placement: { shelfId: 'desk-shelf', x: 0, y: 0, orientation: 'vertical' } })
      .expect(200);

    const removeShelfRes = await agent
      .put('/api/admin/shelves')
      .send({ shelves: initLib.shelves })
      .expect(200);
    expect(removeShelfRes.body.shelves).toHaveLength(3);
    expect(removeShelfRes.body.evictedBookIds).toContain(bookA.id);
    expect(removeShelfRes.body.placements).toHaveLength(0);

    db.close();
  });

  it('4. Fail-closed defaults block unauthenticated writes and hide private notes & borrower names', async () => {
    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, { distDir: path.join(tmpDir, 'no-dist') });
    const authed = await loginAgent(app);

    const createRes = await authed
      .post('/api/admin/books')
      .send({
        title: 'Personal Journal Book',
        color: '#6E3B4E',
        height: 21,
        width: 2.2,
        depth: 14,
      })
      .expect(201);
    const bookId = createRes.body.book.id as string;

    await authed
      .patch(`/api/books/${bookId}/loan`)
      .send({ loaned_to: 'Maria Petrova', loaned_at: '2026-12-10' })
      .expect(200);

    const noteRes = await authed
      .post(`/api/books/${bookId}/notes`)
      .send({ type: 'note', content: 'Very private personal annotation' })
      .expect(201);
    const noteId = noteRes.body.id as string;

    // Unauthenticated GET /api/library hides notes and borrower fields by default
    const anonLib = await request(app).get('/api/library').expect(200);
    expect(anonLib.body.privateFieldsHidden).toBe(true);
    expect(anonLib.body.notes).toEqual([]);
    const anonBook = anonLib.body.books.find((b: { id: string }) => b.id === bookId);
    expect(anonBook).toBeDefined();
    expect(anonBook.loaned_to).toBeNull();
    expect(anonBook.loaned_at).toBeNull();

    // Unauthenticated reader writes all fail closed with 401
    await request(app)
      .post(`/api/books/${bookId}/notes`)
      .send({ type: 'note', content: 'Unauthorized note' })
      .expect(401);
    await request(app)
      .patch(`/api/notes/${noteId}`)
      .send({ content: 'Tampered' })
      .expect(401);
    await request(app).delete(`/api/notes/${noteId}`).expect(401);
    await request(app)
      .patch(`/api/books/${bookId}/reading`)
      .send({ reading_status: 'finished' })
      .expect(401);
    await request(app)
      .patch(`/api/books/${bookId}/loan`)
      .send({ loaned_to: 'Attacker', loaned_at: '2026-12-17' })
      .expect(401);

    // Authenticated GET /api/library returns all private notes & borrower info
    const authedLib = await authed.get('/api/library').expect(200);
    expect(authedLib.body.privateFieldsHidden).toBe(false);
    expect(authedLib.body.notes).toHaveLength(1);
    expect(authedLib.body.notes[0].content).toBe('Very private personal annotation');
    const authedBook = authedLib.body.books.find((b: { id: string }) => b.id === bookId);
    expect(authedBook.loaned_to).toBe('Maria Petrova');

    db.close();
  });

  it('5. Spoofing X-Forwarded-For does NOT bypass login rate limiting when TRUST_PROXY=false and bounds memory', async () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('loopback')).toBe('loopback');

    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, {
      distDir: path.join(tmpDir, 'no-dist'),
      trustProxy: false,
      loginRateLimitMax: 3,
      loginRateLimitWindowMs: 60_000,
    });

    for (let i = 1; i <= 3; i++) {
      await request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', `203.0.113.${i}`)
        .send({ password: 'wrong-password' })
        .expect(401);
    }

    const blocked = await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', '198.51.100.99')
      .send({ password: 'wrong-password' })
      .expect(429);
    expect(blocked.body.error).toMatch(/too many login attempts/i);

    let fakeNow = 1_000_000;
    const limiter = createLoginRateLimiter({
      windowMs: 1000,
      maxAttempts: 5,
      maxEntries: 3,
      pruneIntervalMs: 500,
      now: () => fakeNow,
    });

    limiter.check('10.0.0.1');
    limiter.check('10.0.0.2');
    limiter.check('10.0.0.3');
    expect(limiter.size()).toBe(3);

    limiter.check('10.0.0.4');
    expect(limiter.size()).toBe(3);

    fakeNow += 1500;
    limiter.check('10.0.0.5');
    expect(limiter.size()).toBe(1);

    db.close();
  });

  it('6. Server startup refuses placeholder, weak, or missing secrets', () => {
    const placeholderCheck = validateStartupSecrets({
      ADMIN_PASSWORD: 'change-me-to-a-strong-password',
      SESSION_SECRET: 'replace-with-a-long-random-hex-secret',
    });
    expect(placeholderCheck.ok).toBe(false);
    expect(placeholderCheck.errors.length).toBe(2);

    const shortCheck = validateStartupSecrets({
      ADMIN_PASSWORD: 'short',
      SESSION_SECRET: 'too-short-secret',
    });
    expect(shortCheck.ok).toBe(false);

    const strongCheck = validateStartupSecrets({
      ADMIN_PASSWORD: TEST_ADMIN_PASSWORD,
      SESSION_SECRET: TEST_SESSION_SECRET,
    });
    expect(strongCheck.ok).toBe(true);

    const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
    const serverEntry = path.resolve(process.cwd(), 'server/index.ts');
    const proc = spawnSync(tsxBin, [serverEntry], {
      cwd: tmpDir,
      env: {
        ...process.env,
        DB_PATH: dbPath,
        ADMIN_PASSWORD: 'change-me-to-a-strong-password',
        SESSION_SECRET: 'replace-with-a-long-random-hex-secret',
      },
      encoding: 'utf8',
      timeout: 10000,
    });

    expect(proc.status).not.toBe(0);
    expect(proc.stderr).toMatch(/Refusing to start/i);
  });

  it('7. Server-side geometry & collision validation rejects invalid placements with HTTP 400', async () => {
    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, { distDir: path.join(tmpDir, 'no-dist') });
    const agent = await loginAgent(app);

    const bookA = (
      await agent
        .post('/api/admin/books')
        .send({ title: 'Book A', color: '#3A4E8C', height: 20, width: 3, depth: 14 })
        .expect(201)
    ).body.book.id as string;

    const bookB = (
      await agent
        .post('/api/admin/books')
        .send({ title: 'Book B', color: '#8C3A4E', height: 20, width: 3, depth: 14 })
        .expect(201)
    ).body.book.id as string;

    await agent
      .put(`/api/admin/books/${bookA}/placement`)
      .send({
        placement: { shelfId: 'wall-shelf', x: 0, y: 0, orientation: 'horizontal' },
      })
      .expect(200);

    // 1. Out of bounds
    await agent
      .put(`/api/admin/books/${bookB}/placement`)
      .send({ placement: { shelfId: 'wall-shelf', x: -2, y: 0, orientation: 'vertical' } })
      .expect(400);

    await agent
      .put(`/api/admin/books/${bookB}/placement`)
      .send({ placement: { shelfId: 'wall-shelf', x: 44, y: 0, orientation: 'vertical' } })
      .expect(400);

    // 2. Overlap with Book A
    await agent
      .put(`/api/admin/books/${bookB}/placement`)
      .send({ placement: { shelfId: 'wall-shelf', x: 5, y: 0, orientation: 'vertical' } })
      .expect(400);

    // 3. L-cutout intersection on Niche A
    await agent
      .put(`/api/admin/books/${bookB}/placement`)
      .send({ placement: { shelfId: 'niche-a', x: 16, y: 0, orientation: 'vertical' } })
      .expect(400);

    // 4. Floating book in mid-air
    await agent
      .put(`/api/admin/books/${bookB}/placement`)
      .send({ placement: { shelfId: 'wall-shelf', x: 25, y: 10, orientation: 'vertical' } })
      .expect(400);

    // 5. Center-of-mass tipping edge-sliver stack
    await agent
      .put(`/api/admin/books/${bookB}/placement`)
      .send({ placement: { shelfId: 'wall-shelf', x: 19.55, y: 3, orientation: 'horizontal' } })
      .expect(400);

    // 6. Valid centered stack on top of Book A
    await agent
      .put(`/api/admin/books/${bookB}/placement`)
      .send({ placement: { shelfId: 'wall-shelf', x: 0, y: 3, orientation: 'horizontal' } })
      .expect(200);

    db.close();
  });

  it('8. Uses stateless HMAC httpOnly cookie auth without revoked_tokens table and clears cookie on logout', async () => {
    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, { distDir: path.join(tmpDir, 'no-dist') });

    // Verify simplified SQLite schema has no revoked_tokens, library_meta, or books.deleted_at
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
    ).map((t) => t.name);
    expect(tables).not.toContain('revoked_tokens');
    expect(tables).not.toContain('library_meta');
    const bookCols = (
      db.prepare('PRAGMA table_info(books)').all() as { name: string }[]
    ).map((c) => c.name);
    expect(bookCols).not.toContain('deleted_at');

    const agent = await loginAgent(app);
    const meBefore = await agent.get('/api/auth/me').expect(200);
    expect(meBefore.body.authenticated).toBe(true);

    // Logout clears cookie cleanly
    const logoutRes = await agent
      .post('/api/auth/logout')
      .set('X-Requested-With', 'ShelfScale')
      .expect(200);
    expect(logoutRes.body.authenticated).toBe(false);

    const meAfter = await agent.get('/api/auth/me').expect(200);
    expect(meAfter.body.authenticated).toBe(false);

    db.close();
  });

  it('9. Enforces logout CSRF, strict CSP header, tiered JSON body limits, and strict ISO date validation', async () => {
    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, { distDir: path.join(tmpDir, 'no-dist') });
    const agent = await loginAgent(app);

    // 1. Strict CSP header
    const healthRes = await request(app).get('/api/health').expect(200);
    expect(healthRes.headers['content-security-policy']).toBe(CONTENT_SECURITY_POLICY);
    expect(healthRes.headers['content-security-policy']).toContain("default-src 'self'");
    expect(healthRes.headers['content-security-policy']).toContain("script-src 'self'");
    expect(healthRes.headers['content-security-policy']).not.toContain('fonts.googleapis.com');

    // 2. Logout CSRF protection
    await agent.post('/api/auth/logout').set('Origin', 'https://evil.example').expect(403);
    await agent
      .post('/api/auth/logout')
      .set('Referer', 'https://evil.example/attack')
      .expect(403);
    await agent.post('/api/auth/logout').set('Sec-Fetch-Site', 'cross-site').expect(403);
    await agent.post('/api/auth/logout').expect(403);

    const stillAuthed = await agent.get('/api/auth/me').expect(200);
    expect(stillAuthed.body.authenticated).toBe(true);

    // 3. Global 100kb JSON limit vs 5mb /api/admin/import limit
    const initLib = await agent.get('/api/library').expect(200);

    const oversizedForGlobal = 'x'.repeat(120 * 1024);
    await agent
      .post('/api/admin/books')
      .send({
        title: oversizedForGlobal,
        color: '#3A4E8C',
        height: 20,
        width: 2,
        depth: 14,
      })
      .expect(413);

    const manyBooks = Array.from({ length: 650 }, (_, i) => ({
      id: `bulk-book-${i}`,
      title: `Imported Volume Number ${i} — ${'A'.repeat(120)}`,
      color: '#3A4E8C',
      height: 21,
      width: 2.5,
      depth: 14,
    }));
    const importPayload = {
      backup: {
        version: 2,
        shelves: initLib.body.shelves,
        books: manyBooks,
        placements: [],
        notes: [],
      },
    };
    expect(Buffer.byteLength(JSON.stringify(importPayload), 'utf8')).toBeGreaterThan(100 * 1024);
    const importRes = await agent.post('/api/admin/import').send(importPayload).expect(200);
    expect(importRes.body.booksCount).toBe(650);

    // 4. Strict ISO date validation
    expect(normalizeOptionalDate('2026-12-17')).toBe('2026-12-17');
    expect(normalizeOptionalDate('2024-02-29')).toBe('2024-02-29');
    expect(normalizeOptionalDate('2026-02-29')).toBeNull();
    expect(normalizeOptionalDate('2026-02-30')).toBeNull();
    expect(normalizeOptionalDate('2026-13-01')).toBeNull();
    expect(normalizeOptionalDate('arbitrary-string')).toBeNull();

    const targetBookId = 'bulk-book-0';
    await agent
      .patch(`/api/books/${targetBookId}/reading`)
      .send({ reading_status: 'reading', started_at: '2026-02-30' })
      .expect(400);
    await agent
      .patch(`/api/books/${targetBookId}/reading`)
      .send({ reading_status: 'reading', started_at: 'not-a-date' })
      .expect(400);
    await agent
      .patch(`/api/books/${targetBookId}/loan`)
      .send({ loaned_to: 'Elena', loaned_at: '2026-13-01' })
      .expect(400);

    const validReading = await agent
      .patch(`/api/books/${targetBookId}/reading`)
      .send({ reading_status: 'finished', started_at: '2024-02-29', finished_at: '2026-12-17' })
      .expect(200);
    expect(validReading.body.started_at).toBe('2024-02-29');
    expect(validReading.body.finished_at).toBe('2026-12-17');

    db.close();
  });

  it('10. Migrates legacy SQLite database cleanly while preserving all books, shelves, placements, and notes', () => {
    // Construct a legacy database with deleted_at, revoked_tokens, and library_meta
    const legacy = new Database(dbPath);
    legacy.pragma('foreign_keys = ON');
    legacy.exec(`
      CREATE TABLE library_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO library_meta VALUES ('revision', '9'), ('layout_revision', '9'), ('metadata_revision', '4');
      CREATE TABLE revoked_tokens (jti TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
      CREATE INDEX idx_revoked_tokens_expires_at ON revoked_tokens(expires_at);
      INSERT INTO revoked_tokens VALUES ('old-jti', 9999999999999);
      CREATE TABLE shelves (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, subtitle TEXT,
        type TEXT NOT NULL CHECK(type IN ('rect', 'l-shape')),
        width REAL, height REAL, tall_side TEXT CHECK(tall_side IN ('left', 'right')),
        total_width REAL, tall_width REAL, tall_height REAL, low_height REAL,
        depth REAL NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO shelves VALUES ('wall-shelf', 'Wall Shelf', 'Rectangular', 'rect', 45, 25, NULL, NULL, NULL, NULL, NULL, 20, 0);
      CREATE TABLE books (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, color TEXT NOT NULL,
        height REAL NOT NULL, width REAL NOT NULL, depth REAL NOT NULL,
        reading_status TEXT NOT NULL DEFAULT 'unread',
        started_at TEXT, finished_at TEXT, loaned_to TEXT, loaned_at TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        deleted_at TEXT DEFAULT NULL
      );
      CREATE INDEX idx_books_deleted_at ON books(deleted_at);
      INSERT INTO books VALUES ('b1', 'Preserved Book', '#3A4E8C', 21, 2.5, 14, 'reading', '2026-01-01', NULL, NULL, NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', NULL);
      INSERT INTO books VALUES ('b2', 'Old Soft Deleted', '#8C3A4E', 21, 2.5, 14, 'unread', NULL, NULL, NULL, NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z');
      CREATE TABLE placements (
        book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
        shelf_id TEXT NOT NULL REFERENCES shelves(id) ON DELETE CASCADE,
        x REAL NOT NULL, y REAL NOT NULL, rotated INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO placements VALUES ('b1', 'wall-shelf', 2, 0, 0);
      CREATE TABLE notes (
        id TEXT PRIMARY KEY, book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        type TEXT NOT NULL DEFAULT 'note', content TEXT NOT NULL, page_number TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      INSERT INTO notes VALUES ('n1', 'b1', 'quote', 'Keep this note!', '10', '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z');
    `);
    legacy.close();

    // Open with initDatabase -> migrates cleanly
    const migrated = initDatabase({ dbPath, skipCwdMigration: true });

    const tables = (
      migrated
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all() as { name: string }[]
    ).map((t) => t.name);
    expect(tables).not.toContain('revoked_tokens');
    expect(tables).not.toContain('library_meta');

    const bookCols = (
      migrated.prepare('PRAGMA table_info(books)').all() as { name: string }[]
    ).map((c) => c.name);
    expect(bookCols).not.toContain('deleted_at');

    expect(migrated.prepare('SELECT id, title FROM books').all()).toEqual([
      { id: 'b1', title: 'Preserved Book' },
    ]);
    expect(migrated.prepare('SELECT book_id, shelf_id, x, y FROM placements').all()).toEqual([
      { book_id: 'b1', shelf_id: 'wall-shelf', x: 2, y: 0 },
    ]);
    expect(migrated.prepare('SELECT id, content FROM notes').all()).toEqual([
      { id: 'n1', content: 'Keep this note!' },
    ]);

    migrated.close();
  });
});
