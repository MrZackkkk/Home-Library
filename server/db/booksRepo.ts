import type Database from 'better-sqlite3';
import {
  EPS,
  getPlacedBookRects,
  getVisualDimensions,
  isPlacementSupported,
  roundCm,
  settleShelfPlacements,
  validateRectInShelf,
  validateShelfPlacements,
} from '../../src/engine/physics.js';
import type { Book, FullLibraryResponse, Orientation, Placement } from '../types.js';
import { getFullLibrary } from './backupRepo.js';
import {
  generateServerId,
  normalizeHex,
  normalizeOptionalText,
  normalizeReadingStatus,
  nowIso,
  parseStrictOptionalDate,
} from './helpers.js';
import { getAllShelves } from './shelvesRepo.js';

interface BookRow {
  id: string;
  title: string;
  color: string;
  height: number;
  width: number;
  depth: number;
  reading_status: string;
  started_at: string | null;
  finished_at: string | null;
  loaned_to: string | null;
  loaned_at: string | null;
  created_at: string;
  updated_at: string;
}

interface PlacementRow {
  book_id: string;
  shelf_id: string;
  x: number;
  y: number;
  rotated: number;
}

function rowToBook(row: BookRow): Book {
  return {
    id: row.id,
    title: row.title,
    color: row.color,
    height: Number(row.height),
    width: Number(row.width),
    depth: Number(row.depth),
    reading_status: normalizeReadingStatus(row.reading_status),
    started_at: row.started_at,
    finished_at: row.finished_at,
    loaned_to: row.loaned_to,
    loaned_at: row.loaned_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function rowToPlacement(row: PlacementRow): Placement {
  const rotated = Boolean(row.rotated);
  return {
    bookId: row.book_id,
    shelfId: row.shelf_id,
    x: Number(row.x),
    y: Number(row.y),
    orientation: rotated ? 'horizontal' : 'vertical',
    rotated,
  };
}

function parsePlacementItem(
  raw: unknown,
  fallbackBookId?: string
): {
  bookId: string;
  shelfId: string;
  x: number;
  y: number;
  orientation: Orientation;
  rotated: 0 | 1;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const rawBookId = rec.bookId ?? rec.book_id ?? fallbackBookId;
  const bookId = String(rawBookId ?? '').trim();
  const shelfId = String(rec.shelfId ?? rec.shelf_id ?? '').trim();
  const x = Number(rec.x);
  const y = Number(rec.y);
  if (
    !bookId ||
    !shelfId ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    x < -EPS ||
    y < -EPS
  ) {
    return null;
  }
  const rotated: 0 | 1 =
    rec.rotated === true || rec.rotated === 1 || rec.orientation === 'horizontal' ? 1 : 0;
  return {
    bookId,
    shelfId,
    x: roundCm(Math.max(0, x)),
    y: roundCm(Math.max(0, y)),
    orientation: rotated ? 'horizontal' : 'vertical',
    rotated,
  };
}

export function getAllBooks(db: Database.Database): Book[] {
  const rows = db.prepare('SELECT * FROM books ORDER BY rowid ASC').all() as BookRow[];
  return rows.map(rowToBook);
}

export function getBookById(db: Database.Database, bookId: string): Book | null {
  const row = db.prepare('SELECT * FROM books WHERE id = ?').get(bookId) as BookRow | undefined;
  return row ? rowToBook(row) : null;
}

export function getAllPlacements(db: Database.Database): Placement[] {
  const rows = db
    .prepare(
      `SELECT p.book_id, p.shelf_id, p.x, p.y, p.rotated
       FROM placements p
       INNER JOIN books b ON b.id = p.book_id
       ORDER BY p.shelf_id ASC, p.y ASC, p.x ASC`
    )
    .all() as PlacementRow[];
  return rows.map(rowToPlacement);
}

/**
 * Validates all placements on the specified shelves (or all shelves if omitted) using
 * the shared physics engine: shelf bounds, L-cutout exclusion, zero overlap, and gravity/support.
 */
export function validateShelvesInTx(
  db: Database.Database,
  shelfIds?: Iterable<string>
): void {
  const allShelves = getAllShelves(db);
  const targetSet = shelfIds ? new Set(shelfIds) : null;
  const shelvesToCheck = targetSet
    ? allShelves.filter((s) => targetSet.has(s.id))
    : allShelves;
  if (shelvesToCheck.length === 0) return;

  const books = getAllBooks(db);
  const bookMap = new Map(books.map((b) => [b.id, b]));
  const allPlacements = getAllPlacements(db);

  for (const shelf of shelvesToCheck) {
    const check = validateShelfPlacements(shelf, allPlacements, bookMap);
    if (!check.valid) {
      throw new Error(
        `Invalid placement on "${shelf.name}" for book "${check.bookId}": ${check.reason}`
      );
    }
  }
}

/**
 * Runs gravity settling through `src/engine/physics` for the specified shelves (or all shelves)
 * inside the current transaction, persists the settled placements, and validates invariants.
 */
export function settleAndPersistShelvesInTx(
  db: Database.Database,
  shelfIds?: Iterable<string>
): { evictedBookIds: string[] } {
  const allShelves = getAllShelves(db);
  const targetSet = shelfIds ? new Set(shelfIds) : null;
  const targetShelves = targetSet
    ? allShelves.filter((s) => targetSet.has(s.id))
    : allShelves;
  if (targetShelves.length === 0) return { evictedBookIds: [] };

  const books = getAllBooks(db);
  const bookMap = new Map(books.map((b) => [b.id, b]));
  let workingPlacements = getAllPlacements(db);
  const evictedBookIds: string[] = [];

  const deleteShelfStmt = db.prepare('DELETE FROM placements WHERE shelf_id = ?');
  const insertStmt = db.prepare(`
    INSERT INTO placements (book_id, shelf_id, x, y, rotated)
    VALUES (?, ?, ?, ?, ?)
  `);

  for (const shelf of targetShelves) {
    const settled = settleShelfPlacements(shelf, workingPlacements, bookMap);
    workingPlacements = settled.placements;
    evictedBookIds.push(...settled.evictedBookIds);

    deleteShelfStmt.run(shelf.id);
    for (const p of workingPlacements) {
      if (p.shelfId !== shelf.id) continue;
      insertStmt.run(p.bookId, p.shelfId, p.x, p.y, p.orientation === 'horizontal' ? 1 : 0);
    }
  }

  validateShelvesInTx(
    db,
    targetShelves.map((s) => s.id)
  );

  return { evictedBookIds };
}

export function replacePlacementsInTx(db: Database.Database, rawPlacements: unknown[]): void {
  const activeBookIds = new Set(
    (db.prepare('SELECT id FROM books').all() as { id: string }[]).map((r) => r.id)
  );
  const validShelfIds = new Set(
    (db.prepare('SELECT id FROM shelves').all() as { id: string }[]).map((r) => r.id)
  );

  const insert = db.prepare(`
    INSERT INTO placements (book_id, shelf_id, x, y, rotated)
    VALUES (?, ?, ?, ?, ?)
  `);

  db.prepare('DELETE FROM placements').run();
  const seen = new Set<string>();
  for (const raw of rawPlacements) {
    const parsed = parsePlacementItem(raw);
    if (!parsed) {
      throw new Error('Invalid placement entry in placements array');
    }
    if (!activeBookIds.has(parsed.bookId) || !validShelfIds.has(parsed.shelfId)) {
      throw new Error(
        `Placement references unknown book "${parsed.bookId}" or shelf "${parsed.shelfId}"`
      );
    }
    if (seen.has(parsed.bookId)) {
      throw new Error(`Duplicate placement for book "${parsed.bookId}"`);
    }
    insert.run(parsed.bookId, parsed.shelfId, parsed.x, parsed.y, parsed.rotated);
    seen.add(parsed.bookId);
  }

  validateShelvesInTx(db);
}

function replaceSingleShelfPlacementsInTx(
  db: Database.Database,
  shelfId: string,
  rawPlacements: unknown[]
): void {
  const shelfExists = db.prepare('SELECT 1 FROM shelves WHERE id = ?').get(shelfId);
  if (!shelfExists) {
    throw new Error(`Shelf "${shelfId}" not found`);
  }

  const activeBookIds = new Set(
    (db.prepare('SELECT id FROM books').all() as { id: string }[]).map((r) => r.id)
  );

  db.prepare('DELETE FROM placements WHERE shelf_id = ?').run(shelfId);

  const upsert = db.prepare(`
    INSERT INTO placements (book_id, shelf_id, x, y, rotated)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(book_id) DO UPDATE SET
      shelf_id = excluded.shelf_id,
      x = excluded.x,
      y = excluded.y,
      rotated = excluded.rotated
  `);

  const seen = new Set<string>();
  for (const raw of rawPlacements) {
    const parsed = parsePlacementItem(raw);
    if (!parsed) {
      throw new Error('Invalid placement payload (coordinates must be non-negative numbers)');
    }
    if (parsed.shelfId !== shelfId) {
      throw new Error(
        `Placement shelfId "${parsed.shelfId}" does not match target shelf "${shelfId}"`
      );
    }
    if (!activeBookIds.has(parsed.bookId)) {
      throw new Error(`Placement references unknown book "${parsed.bookId}"`);
    }
    if (seen.has(parsed.bookId)) {
      throw new Error(`Duplicate placement for book "${parsed.bookId}"`);
    }
    upsert.run(parsed.bookId, shelfId, parsed.x, parsed.y, parsed.rotated);
    seen.add(parsed.bookId);
  }

  validateShelvesInTx(db, [shelfId]);
}

// ===== Reader Write Operations =====

export function updateBookReading(
  db: Database.Database,
  bookId: string,
  input: {
    reading_status?: unknown;
    started_at?: unknown;
    finished_at?: unknown;
  }
): Book | null {
  let result: Book | null = null;
  const tx = db.transaction(() => {
    const existing = getBookById(db, bookId);
    if (!existing) return;

    const readingStatus =
      input.reading_status !== undefined
        ? normalizeReadingStatus(input.reading_status)
        : existing.reading_status;
    const startedAt =
      input.started_at !== undefined
        ? parseStrictOptionalDate(input.started_at, 'started_at')
        : existing.started_at;
    const finishedAt =
      input.finished_at !== undefined
        ? parseStrictOptionalDate(input.finished_at, 'finished_at')
        : existing.finished_at;

    db.prepare(`
      UPDATE books
      SET reading_status = ?, started_at = ?, finished_at = ?, updated_at = ?
      WHERE id = ?
    `).run(readingStatus, startedAt, finishedAt, nowIso(), bookId);

    result = getBookById(db, bookId);
  });

  tx();
  return result;
}

export function updateBookLoan(
  db: Database.Database,
  bookId: string,
  input: {
    loaned_to?: unknown;
    loaned_at?: unknown;
  }
): Book | null {
  let result: Book | null = null;
  const tx = db.transaction(() => {
    const existing = getBookById(db, bookId);
    if (!existing) return;

    const loanedTo = normalizeOptionalText(input.loaned_to, 100);
    const loanedAt = loanedTo ? parseStrictOptionalDate(input.loaned_at, 'loaned_at') : null;

    db.prepare(`
      UPDATE books
      SET loaned_to = ?, loaned_at = ?, updated_at = ?
      WHERE id = ?
    `).run(loanedTo, loanedAt, nowIso(), bookId);

    result = getBookById(db, bookId);
  });

  tx();
  return result;
}

// ===== Owner Catalog & Layout Operations (Server-Authoritative Physics) =====

export function createBook(
  db: Database.Database,
  input: {
    id?: string;
    title: string;
    color: string;
    height: number;
    width: number;
    depth: number;
  }
): { book: Book; library: FullLibraryResponse } {
  const id =
    typeof input.id === 'string' && input.id.trim()
      ? input.id.trim()
      : generateServerId('book');
  const title = input.title.trim();
  const color = normalizeHex(input.color);
  const ts = nowIso();

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO books (
        id, title, color, height, width, depth,
        reading_status, started_at, finished_at, loaned_to, loaned_at,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'unread', NULL, NULL, NULL, NULL, ?, ?)
    `).run(id, title, color, input.height, input.width, input.depth, ts, ts);
  });

  tx();
  const library = getFullLibrary(db, { includePrivateFields: true });
  return { book: getBookById(db, id)!, library };
}

export function updateBookCatalog(
  db: Database.Database,
  bookId: string,
  input: {
    title: string;
    color: string;
    height: number;
    width: number;
    depth: number;
  }
): {
  book: Book;
  placements: Placement[];
  evictedBookIds: string[];
  library: FullLibraryResponse;
} | null {
  let found = false;
  let evictedBookIds: string[] = [];

  const tx = db.transaction(() => {
    const existing = getBookById(db, bookId);
    if (!existing) return;
    found = true;

    const existingPlacement = db
      .prepare('SELECT shelf_id FROM placements WHERE book_id = ?')
      .get(bookId) as { shelf_id: string } | undefined;

    db.prepare(`
      UPDATE books
      SET title = ?, color = ?, height = ?, width = ?, depth = ?, updated_at = ?
      WHERE id = ?
    `).run(
      input.title.trim(),
      normalizeHex(input.color),
      input.height,
      input.width,
      input.depth,
      nowIso(),
      bookId
    );

    if (existingPlacement) {
      const settled = settleAndPersistShelvesInTx(db, [existingPlacement.shelf_id]);
      evictedBookIds = settled.evictedBookIds;
    }
  });

  tx();
  if (!found) return null;

  const library = getFullLibrary(db, { includePrivateFields: true });
  return {
    book: getBookById(db, bookId)!,
    placements: library.placements,
    evictedBookIds,
    library,
  };
}

/**
 * Hard-deletes a book inside a transaction (cascading placements & notes) and settles
 * the book's former shelf through the physics engine so stacked books drop cleanly.
 */
export function deleteBook(
  db: Database.Database,
  bookId: string
): {
  ok: true;
  id: string;
  placements: Placement[];
  evictedBookIds: string[];
  library: FullLibraryResponse;
} | null {
  let deleted = false;
  let evictedBookIds: string[] = [];

  const tx = db.transaction(() => {
    const existingPlacement = db
      .prepare('SELECT shelf_id FROM placements WHERE book_id = ?')
      .get(bookId) as { shelf_id: string } | undefined;

    const res = db.prepare('DELETE FROM books WHERE id = ?').run(bookId);
    if (res.changes === 0) return;
    deleted = true;

    if (existingPlacement) {
      const settled = settleAndPersistShelvesInTx(db, [existingPlacement.shelf_id]);
      evictedBookIds = settled.evictedBookIds;
    }
  });

  tx();
  if (!deleted) return null;

  const library = getFullLibrary(db, { includePrivateFields: true });
  return {
    ok: true,
    id: bookId,
    placements: library.placements,
    evictedBookIds,
    library,
  };
}

/**
 * Authoritative placement mutation: accepts the client's placement intent for a single book,
 * validates bounds/overlap/cutout/center-of-mass support and settles affected shelves via
 * `src/engine/physics` inside the transaction, returning the authoritative library state.
 */
export function setBookPlacement(
  db: Database.Database,
  bookId: string,
  rawPlacement: unknown | null
): {
  placements: Placement[];
  evictedBookIds: string[];
  library: FullLibraryResponse;
} | null {
  let found = false;
  let evictedBookIds: string[] = [];

  const tx = db.transaction(() => {
    const book = getBookById(db, bookId);
    if (!book) return;
    found = true;

    const oldPlacement = db
      .prepare('SELECT shelf_id FROM placements WHERE book_id = ?')
      .get(bookId) as { shelf_id: string } | undefined;

    if (rawPlacement === null) {
      db.prepare('DELETE FROM placements WHERE book_id = ?').run(bookId);
      if (oldPlacement) {
        const settled = settleAndPersistShelvesInTx(db, [oldPlacement.shelf_id]);
        evictedBookIds = settled.evictedBookIds;
      }
      return;
    }

    const parsed = parsePlacementItem(rawPlacement, bookId);
    if (!parsed || parsed.bookId !== bookId) {
      throw new Error('Invalid placement payload');
    }

    const allShelves = getAllShelves(db);
    const targetShelf = allShelves.find((s) => s.id === parsed.shelfId);
    if (!targetShelf) {
      throw new Error('Target shelf not found');
    }

    // Validate intended target placement against other books on targetShelf before committing
    const books = getAllBooks(db);
    const bookMap = new Map(books.map((b) => [b.id, b]));
    const allPlacements = getAllPlacements(db);
    const others = getPlacedBookRects(targetShelf.id, allPlacements, bookMap, bookId);
    const { w, h } = getVisualDimensions(book, parsed.orientation);
    const rect = { x: parsed.x, y: parsed.y, w, h };

    const check = validateRectInShelf(targetShelf, rect, others);
    if (!check.valid) {
      throw new Error(`Invalid placement on "${targetShelf.name}": ${check.reason}`);
    }
    if (!isPlacementSupported(rect.x, rect.w, rect.y, others)) {
      throw new Error(
        `Invalid placement on "${targetShelf.name}": Floating or insufficiently supported placement`
      );
    }

    db.prepare(`
      INSERT INTO placements (book_id, shelf_id, x, y, rotated)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(book_id) DO UPDATE SET
        shelf_id = excluded.shelf_id,
        x = excluded.x,
        y = excluded.y,
        rotated = excluded.rotated
    `).run(parsed.bookId, parsed.shelfId, parsed.x, parsed.y, parsed.rotated);

    // Settle any shelf the book moved away from (or moved within) so formerly stacked books drop cleanly
    const shelvesToSettle = new Set<string>();
    if (oldPlacement) {
      shelvesToSettle.add(oldPlacement.shelf_id);
    }
    if (shelvesToSettle.size > 0) {
      const settled = settleAndPersistShelvesInTx(db, shelvesToSettle);
      evictedBookIds = settled.evictedBookIds;
    }

    const touched = new Set<string>([parsed.shelfId]);
    if (oldPlacement) touched.add(oldPlacement.shelf_id);
    validateShelvesInTx(db, touched);
  });

  tx();
  if (!found) return null;

  const library = getFullLibrary(db, { includePrivateFields: true });
  return {
    placements: library.placements,
    evictedBookIds,
    library,
  };
}

/**
 * Replaces all placements on a single shelf (e.g., Return All to Inventory or Undo),
 * validating via `src/engine/physics` inside the transaction.
 */
export function replaceShelfPlacements(
  db: Database.Database,
  shelfId: string,
  rawPlacements: unknown[]
): { placements: Placement[]; library: FullLibraryResponse } | null {
  let found = false;

  const tx = db.transaction(() => {
    const shelf = db.prepare('SELECT 1 FROM shelves WHERE id = ?').get(shelfId);
    if (!shelf) return;
    found = true;

    replaceSingleShelfPlacementsInTx(db, shelfId, rawPlacements);
  });

  tx();
  if (!found) return null;

  const library = getFullLibrary(db, { includePrivateFields: true });
  return { placements: library.placements, library };
}
