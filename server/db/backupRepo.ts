import type Database from 'better-sqlite3';
import { BOOK_LIMITS } from '../../src/shared/validation.js';
import type { FullLibraryResponse, Shelf } from '../types.js';
import { getAllBooks, getAllPlacements } from './booksRepo.js';
import {
  generateServerId,
  normalizeHex,
  normalizeNoteType,
  normalizeOptionalDate,
  normalizeOptionalText,
  normalizeReadingStatus,
  nowIso,
} from './helpers.js';
import { getAllActiveNotes } from './notesRepo.js';
import {
  assertLayoutRevision,
  bumpLayoutRevision,
  bumpMetadataRevision,
  getLayoutRevision,
  getMetadataRevision,
} from './revision.js';
import { getAllShelves, sanitizeShelfInput, upsertShelvesInTx } from './shelvesRepo.js';

export function getFullLibrary(
  db: Database.Database,
  options?: { includePrivateFields?: boolean }
): FullLibraryResponse {
  const includePrivate = options?.includePrivateFields ?? true;
  const shelves = getAllShelves(db);
  const rawBooks = getAllBooks(db);
  const placements = getAllPlacements(db);
  const notes = includePrivate ? getAllActiveNotes(db) : [];
  const books = includePrivate
    ? rawBooks
    : rawBooks.map((b) => ({
        ...b,
        loaned_to: null,
        loaned_at: null,
      }));

  const layoutRevision = getLayoutRevision(db);
  const metadataRevision = getMetadataRevision(db);

  return {
    version: 2,
    revision: layoutRevision,
    layoutRevision,
    metadataRevision,
    privateFieldsHidden: !includePrivate,
    shelves,
    books,
    placements,
    notes,
  };
}

export function exportFullBackup(db: Database.Database) {
  const lib = getFullLibrary(db, { includePrivateFields: true });
  return {
    version: lib.version,
    revision: lib.revision,
    layoutRevision: lib.layoutRevision,
    metadataRevision: lib.metadataRevision,
    exportedAt: nowIso(),
    shelves: lib.shelves,
    books: lib.books,
    placements: lib.placements,
    notes: lib.notes,
  };
}

/**
 * Imports a full JSON backup (v1 legacy or v2 full backup including notes & reader status).
 * When `baseRevision` is provided (admin API restore), enforces optimistic concurrency.
 */
export function importFullBackup(
  db: Database.Database,
  raw: unknown,
  options?: { baseRevision?: number }
): {
  shelvesCount: number;
  booksCount: number;
  placementsCount: number;
  notesCount: number;
  library: FullLibraryResponse;
} {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid JSON backup payload');
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.shelves) || !Array.isArray(obj.books)) {
    throw new Error('Backup JSON must contain shelves and books arrays');
  }

  const shelves: Shelf[] = [];
  const shelfIds = new Set<string>();
  for (const s of obj.shelves) {
    const clean = sanitizeShelfInput(s);
    if (clean && !shelfIds.has(clean.id)) {
      shelves.push(clean);
      shelfIds.add(clean.id);
    }
  }
  if (shelves.length === 0) {
    throw new Error('Backup JSON contains no valid shelves');
  }

  const rawBooks = obj.books;
  const rawPlacements = Array.isArray(obj.placements) ? obj.placements : [];
  const rawNotes = Array.isArray(obj.notes) ? obj.notes : [];

  const ts = nowIso();
  const insertBook = db.prepare(`
    INSERT INTO books (
      id, title, color, height, width, depth,
      reading_status, started_at, finished_at, loaned_to, loaned_at,
      deleted_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
  `);
  const insertPlacement = db.prepare(`
    INSERT INTO placements (book_id, shelf_id, x, y, rotated)
    VALUES (?, ?, ?, ?, ?)
  `);
  const insertNote = db.prepare(`
    INSERT INTO notes (id, book_id, type, content, page_number, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  let booksCount = 0;
  let placementsCount = 0;
  let notesCount = 0;

  const tx = db.transaction(() => {
    if (options?.baseRevision !== undefined) {
      assertLayoutRevision(db, options.baseRevision);
    }

    db.prepare('DELETE FROM notes').run();
    db.prepare('DELETE FROM placements').run();
    db.prepare('DELETE FROM books').run();
    db.prepare('DELETE FROM shelves').run();

    upsertShelvesInTx(db, shelves);

    const bookIds = new Set<string>();
    for (const rawBook of rawBooks) {
      if (!rawBook || typeof rawBook !== 'object') continue;
      const rec = rawBook as Record<string, unknown>;
      const id =
        typeof rec.id === 'string' && rec.id.trim()
          ? rec.id.trim()
          : generateServerId('book');
      if (bookIds.has(id)) continue;
      const height = Number(rec.height);
      const width = Number(rec.width);
      const depth = Number(rec.depth);
      if (!(height > 0 && width > 0 && depth > 0)) continue;
      const title =
        typeof rec.title === 'string' && rec.title.trim()
          ? rec.title.trim().slice(0, BOOK_LIMITS.titleMaxLength)
          : 'Untitled Book';

      const loanedTo = normalizeOptionalText(rec.loaned_to, 100);
      insertBook.run(
        id,
        title,
        normalizeHex(rec.color),
        height,
        width,
        depth,
        normalizeReadingStatus(rec.reading_status),
        normalizeOptionalDate(rec.started_at),
        normalizeOptionalDate(rec.finished_at),
        loanedTo,
        loanedTo ? normalizeOptionalDate(rec.loaned_at) : null,
        typeof rec.created_at === 'string' && rec.created_at ? rec.created_at : ts,
        typeof rec.updated_at === 'string' && rec.updated_at ? rec.updated_at : ts
      );
      bookIds.add(id);
      booksCount++;
    }

    const seenPlacementBooks = new Set<string>();
    for (const rawPlacement of rawPlacements) {
      if (!rawPlacement || typeof rawPlacement !== 'object') continue;
      const rec = rawPlacement as Record<string, unknown>;
      const bookId = String(rec.bookId ?? rec.book_id ?? '');
      const shelfId = String(rec.shelfId ?? rec.shelf_id ?? '');
      if (!bookIds.has(bookId) || !shelfIds.has(shelfId) || seenPlacementBooks.has(bookId)) {
        continue;
      }
      const x = Number(rec.x);
      const y = Number(rec.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const rotated =
        rec.rotated === true || rec.rotated === 1 || rec.orientation === 'horizontal' ? 1 : 0;
      insertPlacement.run(bookId, shelfId, x, y, rotated);
      seenPlacementBooks.add(bookId);
      placementsCount++;
    }

    const seenNoteIds = new Set<string>();
    for (const rawNote of rawNotes) {
      if (!rawNote || typeof rawNote !== 'object') continue;
      const rec = rawNote as Record<string, unknown>;
      const bookId = String(rec.book_id ?? rec.bookId ?? '');
      const content = typeof rec.content === 'string' ? rec.content.trim() : '';
      if (!bookIds.has(bookId) || !content) continue;
      const id =
        typeof rec.id === 'string' && rec.id.trim() && !seenNoteIds.has(rec.id.trim())
          ? rec.id.trim()
          : generateServerId('note');
      insertNote.run(
        id,
        bookId,
        normalizeNoteType(rec.type),
        content,
        normalizeOptionalText(rec.page_number ?? rec.pageNumber, 32),
        typeof rec.created_at === 'string' && rec.created_at ? rec.created_at : ts,
        typeof rec.updated_at === 'string' && rec.updated_at ? rec.updated_at : ts
      );
      seenNoteIds.add(id);
      notesCount++;
    }

    if (options?.baseRevision !== undefined) {
      bumpLayoutRevision(db);
      bumpMetadataRevision(db);
    }
  });

  tx();

  return {
    shelvesCount: shelves.length,
    booksCount,
    placementsCount,
    notesCount,
    library: getFullLibrary(db, { includePrivateFields: true }),
  };
}
