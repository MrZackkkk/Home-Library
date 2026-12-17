import type Database from 'better-sqlite3';
import {
  EPS,
  roundCm,
  validateShelfPlacements,
} from '../../src/engine/physics.js';
import type { Book, BookNote, DeletedBookSummary, Placement } from '../types.js';
import {
  generateServerId,
  normalizeHex,
  normalizeOptionalText,
  normalizeReadingStatus,
  nowIso,
  parseStrictOptionalDate,
} from './helpers.js';
import { getNotesForBook } from './notesRepo.js';
import {
  assertLayoutRevision,
  bumpLayoutRevision,
  bumpMetadataRevision,
  getLayoutRevision,
} from './revision.js';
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
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

interface DeletedBookRow extends BookRow {
  deleted_at: string;
  notes_count: number;
}

interface PlacementRow {
  book_id: string;
  shelf_id: string;
  x: number;
  y: number;
  rotated: number;
}

export interface ShelfPlacementsUpdate {
  shelfId: string;
  placements: unknown[];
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
  raw: unknown
): { bookId: string; shelfId: string; x: number; y: number; rotated: 0 | 1 } | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const bookId = String(rec.bookId ?? rec.book_id ?? '').trim();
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
    rotated,
  };
}

export function getAllBooks(db: Database.Database): Book[] {
  const rows = db
    .prepare('SELECT * FROM books WHERE deleted_at IS NULL ORDER BY rowid ASC')
    .all() as BookRow[];
  return rows.map(rowToBook);
}

export function getDeletedBooks(db: Database.Database): DeletedBookSummary[] {
  const rows = db
    .prepare(
      `SELECT b.*, COUNT(n.id) AS notes_count
       FROM books b
       LEFT JOIN notes n ON n.book_id = b.id
       WHERE b.deleted_at IS NOT NULL
       GROUP BY b.id
       ORDER BY b.deleted_at DESC, b.rowid DESC`
    )
    .all() as DeletedBookRow[];
  return rows.map((row) => ({
    ...rowToBook(row),
    deleted_at: row.deleted_at,
    notes_count: Number(row.notes_count ?? 0),
  }));
}

export function getBookById(
  db: Database.Database,
  bookId: string,
  options?: { includeDeleted?: boolean }
): Book | null {
  const sql = options?.includeDeleted
    ? 'SELECT * FROM books WHERE id = ?'
    : 'SELECT * FROM books WHERE id = ? AND deleted_at IS NULL';
  const row = db.prepare(sql).get(bookId) as BookRow | undefined;
  return row ? rowToBook(row) : null;
}

export function getAllPlacements(db: Database.Database): Placement[] {
  const rows = db
    .prepare(
      `SELECT p.book_id, p.shelf_id, p.x, p.y, p.rotated
       FROM placements p
       INNER JOIN books b ON b.id = p.book_id
       WHERE b.deleted_at IS NULL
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

export function replacePlacementsInTx(db: Database.Database, rawPlacements: unknown[]): void {
  const activeBookIds = new Set(
    (
      db.prepare('SELECT id FROM books WHERE deleted_at IS NULL').all() as { id: string }[]
    ).map((r) => r.id)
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
    (
      db.prepare('SELECT id FROM books WHERE deleted_at IS NULL').all() as { id: string }[]
    ).map((r) => r.id)
  );

  // Clear existing placements on this shelf only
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
      throw new Error(`Placement references unknown or deleted book "${parsed.bookId}"`);
    }
    if (seen.has(parsed.bookId)) {
      throw new Error(`Duplicate placement for book "${parsed.bookId}"`);
    }
    upsert.run(parsed.bookId, shelfId, parsed.x, parsed.y, parsed.rotated);
    seen.add(parsed.bookId);
  }

  validateShelvesInTx(db, [shelfId]);
}

// ===== Reader Write Operations (Metadata Revision Track Only) =====

export function updateBookReading(
  db: Database.Database,
  bookId: string,
  input: {
    reading_status?: unknown;
    started_at?: unknown;
    finished_at?: unknown;
  }
): {
  book: Book;
  revision: number;
  layoutRevision: number;
  metadataRevision: number;
} | null {
  let result: {
    book: Book;
    revision: number;
    layoutRevision: number;
    metadataRevision: number;
  } | null = null;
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
      WHERE id = ? AND deleted_at IS NULL
    `).run(readingStatus, startedAt, finishedAt, nowIso(), bookId);

    const metadataRevision = bumpMetadataRevision(db);
    const layoutRevision = getLayoutRevision(db);
    result = {
      book: getBookById(db, bookId)!,
      revision: layoutRevision,
      layoutRevision,
      metadataRevision,
    };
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
): {
  book: Book;
  revision: number;
  layoutRevision: number;
  metadataRevision: number;
} | null {
  let result: {
    book: Book;
    revision: number;
    layoutRevision: number;
    metadataRevision: number;
  } | null = null;
  const tx = db.transaction(() => {
    const existing = getBookById(db, bookId);
    if (!existing) return;

    const loanedTo = normalizeOptionalText(input.loaned_to, 100);
    const loanedAt = loanedTo
      ? parseStrictOptionalDate(input.loaned_at, 'loaned_at')
      : null;

    db.prepare(`
      UPDATE books
      SET loaned_to = ?, loaned_at = ?, updated_at = ?
      WHERE id = ? AND deleted_at IS NULL
    `).run(loanedTo, loanedAt, nowIso(), bookId);

    const metadataRevision = bumpMetadataRevision(db);
    const layoutRevision = getLayoutRevision(db);
    result = {
      book: getBookById(db, bookId)!,
      revision: layoutRevision,
      layoutRevision,
      metadataRevision,
    };
  });

  tx();
  return result;
}

// ===== Admin Granular Write Operations (Layout Revision Track + Physics Validation) =====

export function createBook(
  db: Database.Database,
  input: {
    id?: string;
    title: string;
    color: string;
    height: number;
    width: number;
    depth: number;
  },
  baseRevision: number
): { book: Book; revision: number; layoutRevision: number } {
  const id =
    typeof input.id === 'string' && input.id.trim()
      ? input.id.trim()
      : generateServerId('book');
  const title = input.title.trim();
  const color = normalizeHex(input.color);
  const ts = nowIso();

  let layoutRevision = 0;
  const tx = db.transaction(() => {
    assertLayoutRevision(db, baseRevision);
    db.prepare(`
      INSERT INTO books (
        id, title, color, height, width, depth,
        reading_status, started_at, finished_at, loaned_to, loaned_at,
        deleted_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'unread', NULL, NULL, NULL, NULL, NULL, ?, ?)
    `).run(id, title, color, input.height, input.width, input.depth, ts, ts);
    layoutRevision = bumpLayoutRevision(db);
  });

  tx();
  return { book: getBookById(db, id)!, revision: layoutRevision, layoutRevision };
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
  },
  baseRevision: number,
  affectedShelves?: ShelfPlacementsUpdate[]
): { book: Book; placements: Placement[]; revision: number; layoutRevision: number } | null {
  let layoutRevision = 0;
  let found = false;

  const tx = db.transaction(() => {
    assertLayoutRevision(db, baseRevision);
    const existing = getBookById(db, bookId);
    if (!existing) return;
    found = true;

    const existingPlacement = db
      .prepare('SELECT shelf_id FROM placements WHERE book_id = ?')
      .get(bookId) as { shelf_id: string } | undefined;

    db.prepare(`
      UPDATE books
      SET title = ?, color = ?, height = ?, width = ?, depth = ?, updated_at = ?
      WHERE id = ? AND deleted_at IS NULL
    `).run(
      input.title.trim(),
      normalizeHex(input.color),
      input.height,
      input.width,
      input.depth,
      nowIso(),
      bookId
    );

    const validatedShelfIds = new Set<string>();
    if (Array.isArray(affectedShelves)) {
      for (const s of affectedShelves) {
        if (s && typeof s.shelfId === 'string' && Array.isArray(s.placements)) {
          replaceSingleShelfPlacementsInTx(db, s.shelfId, s.placements);
          validatedShelfIds.add(s.shelfId);
        }
      }
    }

    if (existingPlacement && !validatedShelfIds.has(existingPlacement.shelf_id)) {
      validateShelvesInTx(db, [existingPlacement.shelf_id]);
    }

    layoutRevision = bumpLayoutRevision(db);
  });

  tx();
  if (!found) return null;

  return {
    book: getBookById(db, bookId)!,
    placements: getAllPlacements(db),
    revision: layoutRevision,
    layoutRevision,
  };
}

/**
 * Soft-deletes a book (sets deleted_at and removes placement) while keeping all associated notes intact.
 */
export function softDeleteBook(
  db: Database.Database,
  bookId: string,
  baseRevision: number,
  affectedShelves?: ShelfPlacementsUpdate[]
): { ok: true; id: string; placements: Placement[]; revision: number; layoutRevision: number } | null {
  let found = false;
  let layoutRevision = 0;

  const tx = db.transaction(() => {
    assertLayoutRevision(db, baseRevision);
    const existing = getBookById(db, bookId);
    if (!existing) return;
    found = true;

    const ts = nowIso();
    db.prepare('UPDATE books SET deleted_at = ?, updated_at = ? WHERE id = ?').run(
      ts,
      ts,
      bookId
    );
    db.prepare('DELETE FROM placements WHERE book_id = ?').run(bookId);

    if (Array.isArray(affectedShelves)) {
      for (const s of affectedShelves) {
        if (s && typeof s.shelfId === 'string' && Array.isArray(s.placements)) {
          replaceSingleShelfPlacementsInTx(db, s.shelfId, s.placements);
        }
      }
    }

    layoutRevision = bumpLayoutRevision(db);
  });

  tx();
  if (!found) return null;

  return {
    ok: true,
    id: bookId,
    placements: getAllPlacements(db),
    revision: layoutRevision,
    layoutRevision,
  };
}

/**
 * Restores a soft-deleted book along with its notes (already preserved in SQLite) and optional placement.
 */
export function restoreBook(
  db: Database.Database,
  bookId: string,
  baseRevision: number,
  options?: {
    placement?: unknown;
    affectedShelves?: ShelfPlacementsUpdate[];
  }
): {
  book: Book;
  placements: Placement[];
  notes: BookNote[];
  revision: number;
  layoutRevision: number;
} | null {
  let found = false;
  let layoutRevision = 0;

  const tx = db.transaction(() => {
    assertLayoutRevision(db, baseRevision);
    const existing = getBookById(db, bookId, { includeDeleted: true });
    if (!existing) return;
    found = true;

    db.prepare('UPDATE books SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(
      nowIso(),
      bookId
    );

    if (Array.isArray(options?.affectedShelves) && options.affectedShelves.length > 0) {
      for (const s of options.affectedShelves) {
        if (s && typeof s.shelfId === 'string' && Array.isArray(s.placements)) {
          replaceSingleShelfPlacementsInTx(db, s.shelfId, s.placements);
        }
      }
    } else if (options?.placement) {
      const parsed = parsePlacementItem(options.placement);
      if (!parsed || parsed.bookId !== bookId) {
        throw new Error('Invalid placement payload');
      }
      const shelfExists = db
        .prepare('SELECT 1 FROM shelves WHERE id = ?')
        .get(parsed.shelfId);
      if (!shelfExists) {
        throw new Error('Target shelf not found');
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
      validateShelvesInTx(db, [parsed.shelfId]);
    }

    layoutRevision = bumpLayoutRevision(db);
  });

  tx();
  if (!found) return null;

  return {
    book: getBookById(db, bookId)!,
    placements: getAllPlacements(db),
    notes: getNotesForBook(db, bookId),
    revision: layoutRevision,
    layoutRevision,
  };
}

/**
 * Explicitly permanent delete (cascades notes & placements). Only invoked when explicitly confirmed.
 */
export function purgeBook(
  db: Database.Database,
  bookId: string,
  baseRevision: number
): { ok: true; id: string; revision: number; layoutRevision: number } | null {
  let deleted = false;
  let layoutRevision = 0;

  const tx = db.transaction(() => {
    assertLayoutRevision(db, baseRevision);
    const res = db.prepare('DELETE FROM books WHERE id = ?').run(bookId);
    if (res.changes > 0) {
      deleted = true;
      layoutRevision = bumpLayoutRevision(db);
    }
  });

  tx();
  if (!deleted) return null;
  return { ok: true, id: bookId, revision: layoutRevision, layoutRevision };
}

/**
 * Granular placement mutation for moving, rotating, placing, or unplacing a single book
 * (with optional settled placements for affected shelf(s)).
 */
export function setBookPlacement(
  db: Database.Database,
  bookId: string,
  baseRevision: number,
  options: {
    placement: unknown | null;
    affectedShelves?: ShelfPlacementsUpdate[];
  }
): { placements: Placement[]; revision: number; layoutRevision: number } | null {
  let found = false;
  let layoutRevision = 0;

  const tx = db.transaction(() => {
    assertLayoutRevision(db, baseRevision);
    const existing = getBookById(db, bookId);
    if (!existing) return;
    found = true;

    const oldPlacement = db
      .prepare('SELECT shelf_id FROM placements WHERE book_id = ?')
      .get(bookId) as { shelf_id: string } | undefined;

    if (Array.isArray(options.affectedShelves) && options.affectedShelves.length > 0) {
      // Remove book's old placement first in case it moved off a shelf
      db.prepare('DELETE FROM placements WHERE book_id = ?').run(bookId);
      const updatedShelfIds = new Set<string>();
      for (const s of options.affectedShelves) {
        if (s && typeof s.shelfId === 'string' && Array.isArray(s.placements)) {
          replaceSingleShelfPlacementsInTx(db, s.shelfId, s.placements);
          updatedShelfIds.add(s.shelfId);
        }
      }
      if (oldPlacement && !updatedShelfIds.has(oldPlacement.shelf_id)) {
        validateShelvesInTx(db, [oldPlacement.shelf_id]);
      }
    } else if (options.placement === null) {
      db.prepare('DELETE FROM placements WHERE book_id = ?').run(bookId);
      if (oldPlacement) {
        validateShelvesInTx(db, [oldPlacement.shelf_id]);
      }
    } else {
      const parsed = parsePlacementItem(options.placement);
      if (!parsed || parsed.bookId !== bookId) {
        throw new Error('Invalid placement payload');
      }
      const shelfExists = db
        .prepare('SELECT 1 FROM shelves WHERE id = ?')
        .get(parsed.shelfId);
      if (!shelfExists) {
        throw new Error('Target shelf not found');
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

      const touched = new Set<string>([parsed.shelfId]);
      if (oldPlacement) touched.add(oldPlacement.shelf_id);
      validateShelvesInTx(db, touched);
    }

    layoutRevision = bumpLayoutRevision(db);
  });

  tx();
  if (!found) return null;
  return { placements: getAllPlacements(db), revision: layoutRevision, layoutRevision };
}

/**
 * Granular placement update for a single shelf (e.g., Return All to Inventory or Undo).
 */
export function replaceShelfPlacements(
  db: Database.Database,
  shelfId: string,
  rawPlacements: unknown[],
  baseRevision: number
): { placements: Placement[]; revision: number; layoutRevision: number } | null {
  let found = false;
  let layoutRevision = 0;

  const tx = db.transaction(() => {
    assertLayoutRevision(db, baseRevision);
    const shelf = db.prepare('SELECT 1 FROM shelves WHERE id = ?').get(shelfId);
    if (!shelf) return;
    found = true;

    replaceSingleShelfPlacementsInTx(db, shelfId, rawPlacements);
    layoutRevision = bumpLayoutRevision(db);
  });

  tx();
  if (!found) return null;
  return { placements: getAllPlacements(db), revision: layoutRevision, layoutRevision };
}
