import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

describe('ShelfScale Backend Security, Concurrency & Data-Safety Integration Tests', () => {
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

  it('1. Rejects destructive whole-state overwrites and blocks invalid-revision restores after load failure', async () => {
    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, { distDir: path.join(tmpDir, 'no-dist') });
    const agent = await loginAgent(app);

    // Seed one real book
    const initial = await agent.get('/api/library').expect(200);
    const rev1 = initial.body.revision as number;
    const created = await agent
      .post('/api/admin/books')
      .send({
        title: 'Real Library Book',
        color: '#3A4E8C',
        height: 21,
        width: 2.5,
        depth: 14,
        baseRevision: rev1,
      })
      .expect(201);
    expect(created.body.book.title).toBe('Real Library Book');

    // Old blind full-state overwrite endpoint must not exist
    await agent
      .put('/api/admin/state')
      .send({ shelves: [], books: [], placements: [] })
      .expect(404);

    // Import without a valid baseRevision (e.g. client stuck at revision 0 after failed load) is rejected
    await agent
      .post('/api/admin/import')
      .send({ baseRevision: 0, backup: { shelves: initial.body.shelves, books: [] } })
      .expect(400);

    // Verify real book is completely intact
    const after = await agent.get('/api/library').expect(200);
    expect(after.body.books).toHaveLength(1);
    expect(after.body.books[0].title).toBe('Real Library Book');

    // Static verification: client Admin Studio never falls back to DEFAULT_LIBRARY_STATE
    const adminStudioSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useAdminStudio.ts'),
      'utf8'
    );
    expect(adminStudioSrc).not.toContain('DEFAULT_LIBRARY_STATE');
    expect(adminStudioSrc).toContain("setLoadState('error')");

    db.close();
  });

  it('2. Soft-deleting a book and undoing (restoring) brings back the book, placement, and all notes intact', async () => {
    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, { distDir: path.join(tmpDir, 'no-dist') });
    const agent = await loginAgent(app);

    const initLib = await agent.get('/api/library').expect(200);
    let rev = initLib.body.revision as number;

    // Create book
    const createRes = await agent
      .post('/api/admin/books')
      .send({
        title: 'Invisible Cities',
        color: '#2D6A74',
        height: 20.5,
        width: 2.0,
        depth: 13.5,
        baseRevision: rev,
      })
      .expect(201);
    const bookId = createRes.body.book.id as string;
    rev = createRes.body.revision as number;

    // Place on wall-shelf
    const placeRes = await agent
      .put(`/api/admin/books/${bookId}/placement`)
      .send({
        baseRevision: rev,
        placement: {
          bookId,
          shelfId: 'wall-shelf',
          x: 2.0,
          y: 0,
          orientation: 'vertical',
        },
      })
      .expect(200);
    rev = placeRes.body.revision as number;

    // Add two personal notes/quotes
    const note1 = await agent
      .post(`/api/books/${bookId}/notes`)
      .send({ type: 'quote', content: 'Cities, like dreams, are made of desires and fears.', page_number: '44' })
      .expect(201);
    rev = note1.body.revision as number;

    const note2 = await agent
      .post(`/api/books/${bookId}/notes`)
      .send({ type: 'thought', content: 'Re-read chapter 5 slowly.' })
      .expect(201);
    rev = note2.body.revision as number;

    // Soft-delete book via normal admin delete
    const delRes = await agent
      .delete(`/api/admin/books/${bookId}`)
      .send({ baseRevision: rev })
      .expect(200);
    rev = delRes.body.revision as number;

    // Active library hides book, placement, and its notes
    const whileDeleted = await agent.get('/api/library').expect(200);
    expect(whileDeleted.body.books.find((b: { id: string }) => b.id === bookId)).toBeUndefined();
    expect(whileDeleted.body.placements.find((p: { bookId: string }) => p.bookId === bookId)).toBeUndefined();
    expect(whileDeleted.body.notes.filter((n: { book_id: string }) => n.book_id === bookId)).toHaveLength(0);

    // Undo deletion via restore endpoint
    const restoreRes = await agent
      .post(`/api/admin/books/${bookId}/restore`)
      .send({
        baseRevision: rev,
        placement: {
          bookId,
          shelfId: 'wall-shelf',
          x: 2.0,
          y: 0,
          orientation: 'vertical',
        },
      })
      .expect(200);

    expect(restoreRes.body.book.id).toBe(bookId);
    expect(restoreRes.body.notes).toHaveLength(2);

    // Verify full library has book, placement, AND both notes restored
    const afterRestore = await agent.get('/api/library').expect(200);
    expect(afterRestore.body.books.find((b: { id: string }) => b.id === bookId)).toBeDefined();
    expect(
      afterRestore.body.placements.find(
        (p: { bookId: string; shelfId: string; x: number }) =>
          p.bookId === bookId && p.shelfId === 'wall-shelf' && p.x === 2.0
      )
    ).toBeDefined();
    const restoredNotes = afterRestore.body.notes.filter(
      (n: { book_id: string }) => n.book_id === bookId
    );
    expect(restoredNotes).toHaveLength(2);
    expect(restoredNotes.map((n: { content: string }) => n.content)).toContain(
      'Cities, like dreams, are made of desires and fears.'
    );

    db.close();
  });

  it('3. Rejects stale revision writes with 409 Conflict without losing newer books', async () => {
    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, { distDir: path.join(tmpDir, 'no-dist') });
    const agent = await loginAgent(app);

    // Both Tab A and Tab B load revision R
    const libSnap = await agent.get('/api/library').expect(200);
    const staleRevision = libSnap.body.revision as number;

    // Tab A adds a book -> revision becomes R + 1
    const tabARes = await agent
      .post('/api/admin/books')
      .send({
        title: 'Tab A Newer Book',
        color: '#C85A32',
        height: 22,
        width: 3,
        depth: 15,
        baseRevision: staleRevision,
      })
      .expect(201);
    const newerRevision = tabARes.body.revision as number;
    expect(newerRevision).toBe(staleRevision + 1);

    // Tab B tries to create a book with staleRevision -> 409 Conflict
    const conflictCreate = await agent
      .post('/api/admin/books')
      .send({
        title: 'Tab B Stale Book',
        color: '#4A6B4E',
        height: 20,
        width: 2,
        depth: 13,
        baseRevision: staleRevision,
      })
      .expect(409);
    expect(conflictCreate.body.code).toBe('REVISION_CONFLICT');
    expect(conflictCreate.body.currentRevision).toBe(newerRevision);

    // Tab B tries to edit shelves with staleRevision -> 409 Conflict
    await agent
      .put('/api/admin/shelves')
      .send({
        baseRevision: staleRevision,
        shelves: libSnap.body.shelves,
        placements: [],
      })
      .expect(409);

    // Verify Tab A's newer book was NOT lost
    const latest = await agent.get('/api/library').expect(200);
    expect(latest.body.books).toHaveLength(1);
    expect(latest.body.books[0].title).toBe('Tab A Newer Book');

    db.close();
  });

  it('4. Fail-closed defaults block unauthenticated writes and hide private notes & borrower names', async () => {
    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, { distDir: path.join(tmpDir, 'no-dist') });
    const authed = await loginAgent(app);

    const initLib = await authed.get('/api/library').expect(200);
    const createRes = await authed
      .post('/api/admin/books')
      .send({
        title: 'Personal Journal Book',
        color: '#6E3B4E',
        height: 21,
        width: 2.2,
        depth: 14,
        baseRevision: initLib.body.revision,
      })
      .expect(201);
    const bookId = createRes.body.book.id as string;

    // Owner records borrower & private note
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

    // Authenticated GET /api/library still returns all private notes & borrower info
    const authedLib = await authed.get('/api/library').expect(200);
    expect(authedLib.body.privateFieldsHidden).toBe(false);
    expect(authedLib.body.notes).toHaveLength(1);
    expect(authedLib.body.notes[0].content).toBe('Very private personal annotation');
    const authedBook = authedLib.body.books.find((b: { id: string }) => b.id === bookId);
    expect(authedBook.loaned_to).toBe('Maria Petrova');

    db.close();
  });

  it('5. Spoofing X-Forwarded-For does NOT bypass login rate limiting when TRUST_PROXY=false', async () => {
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

    // 3 failed attempts each forging a completely different X-Forwarded-For IP
    for (let i = 1; i <= 3; i++) {
      await request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', `203.0.113.${i}`)
        .send({ password: 'wrong-password' })
        .expect(401);
    }

    // 4th attempt with another spoofed X-Forwarded-For IP must still be rate-limited (429)
    const blocked = await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', '198.51.100.99')
      .send({ password: 'wrong-password' })
      .expect(429);
    expect(blocked.body.error).toMatch(/too many login attempts/i);

    db.close();
  });

  it('6. Server startup refuses placeholder, weak, or missing secrets', () => {
    // Unit check against .env.example placeholder values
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

    // Spawn the real server entrypoint with placeholder secrets and verify non-zero exit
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

    const initLib = await agent.get('/api/library').expect(200);
    let rev = initLib.body.layoutRevision as number;

    const bookARes = await agent
      .post('/api/admin/books')
      .send({
        title: 'Book A',
        color: '#3A4E8C',
        height: 20,
        width: 3,
        depth: 14,
        baseRevision: rev,
      })
      .expect(201);
    const bookA = bookARes.body.book.id as string;
    rev = bookARes.body.layoutRevision as number;

    const bookBRes = await agent
      .post('/api/admin/books')
      .send({
        title: 'Book B',
        color: '#8C3A4E',
        height: 20,
        width: 3,
        depth: 14,
        baseRevision: rev,
      })
      .expect(201);
    const bookB = bookBRes.body.book.id as string;
    rev = bookBRes.body.layoutRevision as number;

    // Place Book A validly on wall-shelf at (0, 0) horizontal (20x3)
    const placeA = await agent
      .put(`/api/admin/books/${bookA}/placement`)
      .send({
        baseRevision: rev,
        placement: {
          bookId: bookA,
          shelfId: 'wall-shelf',
          x: 0,
          y: 0,
          orientation: 'horizontal',
        },
      })
      .expect(200);
    rev = placeA.body.layoutRevision as number;

    // 1. Out of bounds (negative x and exceeding shelf width 45cm) -> 400
    await agent
      .put(`/api/admin/books/${bookB}/placement`)
      .send({
        baseRevision: rev,
        placement: {
          bookId: bookB,
          shelfId: 'wall-shelf',
          x: -2,
          y: 0,
          orientation: 'vertical',
        },
      })
      .expect(400);

    await agent
      .put(`/api/admin/books/${bookB}/placement`)
      .send({
        baseRevision: rev,
        placement: {
          bookId: bookB,
          shelfId: 'wall-shelf',
          x: 44,
          y: 0,
          orientation: 'vertical',
        },
      })
      .expect(400);

    // 2. Overlap with Book A ([0, 20] x [0, 3]) -> 400
    await agent
      .put(`/api/admin/books/${bookB}/placement`)
      .send({
        baseRevision: rev,
        placement: {
          bookId: bookB,
          shelfId: 'wall-shelf',
          x: 5,
          y: 0,
          orientation: 'vertical',
        },
      })
      .expect(400);

    // 3. L-cutout intersection on Niche A (tallWidth=17, lowHeight=17.8; vertical 20cm tall at x=16 enters cutout) -> 400
    await agent
      .put(`/api/admin/books/${bookB}/placement`)
      .send({
        baseRevision: rev,
        placement: {
          bookId: bookB,
          shelfId: 'niche-a',
          x: 16,
          y: 0,
          orientation: 'vertical',
        },
      })
      .expect(400);

    // 4. Floating book in mid-air (y=10 with no support below) -> 400
    await agent
      .put(`/api/admin/books/${bookB}/placement`)
      .send({
        baseRevision: rev,
        placement: {
          bookId: bookB,
          shelfId: 'wall-shelf',
          x: 25,
          y: 10,
          orientation: 'vertical',
        },
      })
      .expect(400);

    // 5. Center-of-mass tipping edge-sliver stack (20cm wide at x=19.55 on Book A [0, 20]) -> 400
    await agent
      .put(`/api/admin/books/${bookB}/placement`)
      .send({
        baseRevision: rev,
        placement: {
          bookId: bookB,
          shelfId: 'wall-shelf',
          x: 19.55,
          y: 3,
          orientation: 'horizontal',
        },
      })
      .expect(400);

    // 6. Valid centered stack on top of Book A -> 200
    await agent
      .put(`/api/admin/books/${bookB}/placement`)
      .send({
        baseRevision: rev,
        placement: {
          bookId: bookB,
          shelfId: 'wall-shelf',
          x: 0,
          y: 3,
          orientation: 'horizontal',
        },
      })
      .expect(200);

    db.close();
  });

  it('8. Decouples layoutRevision from reader metadata updates so notes/status never trigger 409 on layout save', async () => {
    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, { distDir: path.join(tmpDir, 'no-dist') });
    const agent = await loginAgent(app);

    const initLib = await agent.get('/api/library').expect(200);
    const initialMetaRev = initLib.body.metadataRevision as number;

    const created = await agent
      .post('/api/admin/books')
      .send({
        title: 'Concurrent Metadata Book',
        color: '#2D6A74',
        height: 21,
        width: 2.5,
        depth: 14,
        baseRevision: initLib.body.layoutRevision,
      })
      .expect(201);
    const bookId = created.body.book.id as string;
    const adminLayoutRev = created.body.layoutRevision as number;

    // Reader updates status, dates, loan, and adds a note from mobile
    const readingRes = await agent
      .patch(`/api/books/${bookId}/reading`)
      .send({ reading_status: 'reading', started_at: '2026-12-10' })
      .expect(200);
    expect(readingRes.body.layoutRevision).toBe(adminLayoutRev);
    expect(readingRes.body.metadataRevision).toBe(initialMetaRev + 1);

    const loanRes = await agent
      .patch(`/api/books/${bookId}/loan`)
      .send({ loaned_to: 'Ivan', loaned_at: '2026-12-12' })
      .expect(200);
    expect(loanRes.body.layoutRevision).toBe(adminLayoutRev);
    expect(loanRes.body.metadataRevision).toBe(initialMetaRev + 2);

    const noteRes = await agent
      .post(`/api/books/${bookId}/notes`)
      .send({ type: 'quote', content: 'Mobile note added during admin drag session' })
      .expect(201);
    expect(noteRes.body.layoutRevision).toBe(adminLayoutRev);
    expect(noteRes.body.metadataRevision).toBe(initialMetaRev + 3);

    // Admin saves a placement using the original adminLayoutRev -> MUST succeed (200, NOT 409)
    const placeRes = await agent
      .put(`/api/admin/books/${bookId}/placement`)
      .send({
        baseRevision: adminLayoutRev,
        placement: {
          bookId,
          shelfId: 'wall-shelf',
          x: 2,
          y: 0,
          orientation: 'vertical',
        },
      })
      .expect(200);
    expect(placeRes.body.layoutRevision).toBe(adminLayoutRev + 1);

    // Stale admin layout write using adminLayoutRev STILL fails with 409 Conflict
    await agent
      .put(`/api/admin/books/${bookId}/placement`)
      .send({
        baseRevision: adminLayoutRev,
        placement: {
          bookId,
          shelfId: 'wall-shelf',
          x: 6,
          y: 0,
          orientation: 'vertical',
        },
      })
      .expect(409);

    db.close();
  });

  it('9. Persists revoked session tokens across server/DB restarts and prunes/bounds rate limiter memory', async () => {
    // Part A: Persisted revoked tokens survive closing DB and creating a brand-new server instance
    const db1 = initDatabase({ dbPath, skipCwdMigration: true });
    const app1 = createApp(db1, { distDir: path.join(tmpDir, 'no-dist') });

    const loginRes = await request(app1)
      .post('/api/auth/login')
      .send({ password: TEST_ADMIN_PASSWORD })
      .expect(200);
    const setCookieHeader = loginRes.headers['set-cookie'];
    const rawCookie = Array.isArray(setCookieHeader) ? setCookieHeader[0] : String(setCookieHeader);
    const sessionCookie = rawCookie.split(';')[0];

    // Cookie works before logout
    const beforeLogout = await request(app1)
      .get('/api/auth/me')
      .set('Cookie', sessionCookie)
      .expect(200);
    expect(beforeLogout.body.authenticated).toBe(true);

    // Logout revokes the token in SQLite
    await request(app1)
      .post('/api/auth/logout')
      .set('Cookie', sessionCookie)
      .set('X-Requested-With', 'ShelfScale')
      .expect(200);

    // Close DB and open a completely fresh DB handle + Express instance (simulating container restart)
    db1.close();
    const db2 = initDatabase({ dbPath, skipCwdMigration: true });
    const app2 = createApp(db2, { distDir: path.join(tmpDir, 'no-dist') });

    const afterRestart = await request(app2)
      .get('/api/auth/me')
      .set('Cookie', sessionCookie)
      .expect(200);
    expect(afterRestart.body.authenticated).toBe(false);

    // Admin endpoint rejects the revoked token after restart
    await request(app2)
      .get('/api/admin/trash')
      .set('Cookie', sessionCookie)
      .expect(401);

    db2.close();

    // Part B: Rate limiter prunes expired IPs and enforces maxEntries bound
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

    // Adding a 4th active IP evicts the oldest so size never exceeds maxEntries (3)
    limiter.check('10.0.0.4');
    expect(limiter.size()).toBe(3);

    // Advance past windowMs: periodic prune clears all expired entries before inserting new IP
    fakeNow += 1500;
    limiter.check('10.0.0.5');
    expect(limiter.size()).toBe(1);
  });

  it('10. Enforces logout CSRF, strict CSP header, tiered JSON body limits, and strict ISO date validation', async () => {
    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, { distDir: path.join(tmpDir, 'no-dist') });
    const agent = await loginAgent(app);

    // 1. Strict CSP header present on responses
    const healthRes = await request(app).get('/api/health').expect(200);
    expect(healthRes.headers['content-security-policy']).toBe(CONTENT_SECURITY_POLICY);
    expect(healthRes.headers['content-security-policy']).toContain("default-src 'self'");
    expect(healthRes.headers['content-security-policy']).toContain("script-src 'self'");
    expect(healthRes.headers['content-security-policy']).not.toContain('fonts.googleapis.com');

    // 2. Logout CSRF protection
    await agent
      .post('/api/auth/logout')
      .set('Origin', 'https://evil.example')
      .expect(403);
    await agent
      .post('/api/auth/logout')
      .set('Referer', 'https://evil.example/attack')
      .expect(403);
    await agent
      .post('/api/auth/logout')
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(403);
    // Missing Origin, Referer, and custom header -> 403
    await agent.post('/api/auth/logout').expect(403);

    // Session is still authenticated because all forged logout requests were blocked
    const stillAuthed = await agent.get('/api/auth/me').expect(200);
    expect(stillAuthed.body.authenticated).toBe(true);

    // 3. Global 100kb JSON limit vs 5mb /api/admin/import limit
    const initLib = await agent.get('/api/library').expect(200);
    let rev = initLib.body.layoutRevision as number;

    const oversizedForGlobal = 'x'.repeat(120 * 1024); // > 100kb
    await agent
      .post('/api/admin/books')
      .send({
        title: oversizedForGlobal,
        color: '#3A4E8C',
        height: 20,
        width: 2,
        depth: 14,
        baseRevision: rev,
      })
      .expect(413);

    // >100kb payload succeeds on POST /api/admin/import (within 5mb limit)
    const manyBooks = Array.from({ length: 650 }, (_, i) => ({
      id: `bulk-book-${i}`,
      title: `Imported Volume Number ${i} — ${'A'.repeat(120)}`,
      color: '#3A4E8C',
      height: 21,
      width: 2.5,
      depth: 14,
    }));
    const importPayload = {
      baseRevision: rev,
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
    rev = importRes.body.library.layoutRevision as number;

    // 4. Strict ISO date validation
    expect(normalizeOptionalDate('2026-12-17')).toBe('2026-12-17');
    expect(normalizeOptionalDate('2024-02-29')).toBe('2024-02-29'); // leap year
    expect(normalizeOptionalDate('2026-02-29')).toBeNull(); // non-leap year
    expect(normalizeOptionalDate('2026-02-30')).toBeNull();
    expect(normalizeOptionalDate('2026-13-01')).toBeNull();
    expect(normalizeOptionalDate('arbitrary-string-truncated-previously')).toBeNull();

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

    // Legitimate logout with X-Requested-With header succeeds
    await agent
      .post('/api/auth/logout')
      .set('X-Requested-With', 'ShelfScale')
      .expect(200);

    db.close();
  });

  it('11. Admin Trash workflow lists soft-deleted books with notes count, supports restore and permanent purge', async () => {
    const db = initDatabase({ dbPath, skipCwdMigration: true });
    const app = createApp(db, { distDir: path.join(tmpDir, 'no-dist') });
    const agent = await loginAgent(app);

    const initLib = await agent.get('/api/library').expect(200);
    let rev = initLib.body.layoutRevision as number;

    const b1 = await agent
      .post('/api/admin/books')
      .send({ title: 'Trash Restore Me', color: '#3A4E8C', height: 21, width: 2.5, depth: 14, baseRevision: rev })
      .expect(201);
    rev = b1.body.layoutRevision;

    const b2 = await agent
      .post('/api/admin/books')
      .send({ title: 'Trash Purge Me', color: '#8C3A4E', height: 21, width: 2.5, depth: 14, baseRevision: rev })
      .expect(201);
    rev = b2.body.layoutRevision;

    await agent
      .post(`/api/books/${b1.body.book.id}/notes`)
      .send({ type: 'note', content: 'Preserved note in trash' })
      .expect(201);

    const del1 = await agent
      .delete(`/api/admin/books/${b1.body.book.id}`)
      .send({ baseRevision: rev })
      .expect(200);
    rev = del1.body.layoutRevision;

    const del2 = await agent
      .delete(`/api/admin/books/${b2.body.book.id}`)
      .send({ baseRevision: rev })
      .expect(200);
    rev = del2.body.layoutRevision;

    const trashRes = await agent.get('/api/admin/trash').expect(200);
    expect(trashRes.body.books).toHaveLength(2);
    const trashB1 = trashRes.body.books.find((b: { id: string }) => b.id === b1.body.book.id);
    expect(trashB1.notes_count).toBe(1);

    // Restore b1
    const restored = await agent
      .post(`/api/admin/books/${b1.body.book.id}/restore`)
      .send({ baseRevision: rev })
      .expect(200);
    rev = restored.body.layoutRevision;
    expect(restored.body.notes).toHaveLength(1);

    // Permanently purge b2
    await agent
      .delete(`/api/admin/books/${b2.body.book.id}?permanent=true`)
      .send({ baseRevision: rev })
      .expect(200);

    const trashAfter = await agent.get('/api/admin/trash').expect(200);
    expect(trashAfter.body.books).toHaveLength(0);

    db.close();
  });
});
