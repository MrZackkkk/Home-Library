import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type {
  Book,
  BookNote,
  FullLibraryResponse,
  NoteType,
  Placement,
  ReadingStatus,
  SearchMatch,
  Shelf,
} from './types.js';

export const DEFAULT_SHELVES: Shelf[] = [
  {
    id: 'wall-shelf',
    name: 'Wall Shelf',
    subtitle: 'Rectangular',
    type: 'rect',
    width: 45.0,
    height: 25.0,
    depth: 20.0,
  },
  {
    id: 'niche-a',
    name: 'L-Shaped Niche A',
    subtitle: 'Tall Left',
    type: 'l-shape',
    tallSide: 'left',
    totalWidth: 34.4,
    tallWidth: 17.0,
    tallHeight: 27.4,
    lowHeight: 17.8,
    depth: 22.0,
  },
  {
    id: 'niche-b',
    name: 'L-Shaped Niche B',
    subtitle: 'Tall Right (Mirrored)',
    type: 'l-shape',
    tallSide: 'right',
    totalWidth: 34.4,
    tallWidth: 17.0,
    tallHeight: 27.4,
    lowHeight: 17.8,
    depth: 22.0,
  },
];

interface ShelfRow {
  id: string;
  name: string;
  subtitle: string | null;
  type: 'rect' | 'l-shape';
  width: number | null;
  height: number | null;
  tall_side: 'left' | 'right' | null;
  total_width: number | null;
  tall_width: number | null;
  tall_height: number | null;
  low_height: number | null;
  depth: number;
  sort_order: number;
}

interface BookRow {
  id: string;
  title: string;
  color: string;
  height: number;
  width: number;
  depth: number;
  reading_status: ReadingStatus;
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

interface NoteRow {
  id: string;
  book_id: string;
  type: NoteType;
  content: string;
  page_number: string | null;
  created_at: string;
  updated_at: string;
}

export function generateServerId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

export function normalizeHex(input: unknown): string {
  if (typeof input !== 'string') return '#3A4E8C';
  const trimmed = input.trim();
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  if (/^#[0-9A-Fa-f]{6}$/.test(withHash)) {
    return withHash.toUpperCase();
  }
  if (/^#[0-9A-Fa-f]{3}$/.test(withHash)) {
    const [, r, g, b] = withHash;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return '#3A4E8C';
}

export function normalizeReadingStatus(value: unknown): ReadingStatus {
  if (value === 'reading' || value === 'finished' || value === 'unread') {
    return value;
  }
  return 'unread';
}

export function normalizeNoteType(value: unknown): NoteType {
  if (value === 'quote' || value === 'thought' || value === 'note') {
    return value;
  }
  return 'note';
}

export function normalizeOptionalDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 32);
}

export function normalizeOptionalText(value: unknown, maxLen = 120): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value).slice(0, maxLen);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}

function nowIso(): string {
  return new Date().toISOString();
}

function rowToShelf(row: ShelfRow): Shelf {
  if (row.type === 'rect') {
    return {
      id: row.id,
      name: row.name,
      subtitle: row.subtitle ?? undefined,
      type: 'rect',
      width: Number(row.width ?? 45),
      height: Number(row.height ?? 25),
      depth: Number(row.depth),
    };
  }
  return {
    id: row.id,
    name: row.name,
    subtitle: row.subtitle ?? undefined,
    type: 'l-shape',
    tallSide: row.tall_side === 'right' ? 'right' : 'left',
    totalWidth: Number(row.total_width ?? 34.4),
    tallWidth: Number(row.tall_width ?? 17),
    tallHeight: Number(row.tall_height ?? 27.4),
    lowHeight: Number(row.low_height ?? 17.8),
    depth: Number(row.depth),
  };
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

function rowToNote(row: NoteRow): BookNote {
  return {
    id: row.id,
    book_id: row.book_id,
    type: normalizeNoteType(row.type),
    content: row.content,
    page_number: row.page_number,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function sanitizeShelfInput(raw: unknown): Shelf | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.id !== 'string' || !rec.id.trim()) return null;
  if (typeof rec.name !== 'string' || !rec.name.trim()) return null;

  if (rec.type === 'rect') {
    const width = Number(rec.width);
    const height = Number(rec.height);
    const depth = Number(rec.depth);
    if (!(width > 0 && height > 0 && depth > 0)) return null;
    return {
      id: rec.id.trim(),
      name: rec.name.trim(),
      subtitle: typeof rec.subtitle === 'string' ? rec.subtitle.trim() : 'Rectangular',
      type: 'rect',
      width,
      height,
      depth,
    };
  }

  if (rec.type === 'l-shape') {
    const totalWidth = Number(rec.totalWidth ?? rec.total_width);
    const tallWidth = Number(rec.tallWidth ?? rec.tall_width);
    const tallHeight = Number(rec.tallHeight ?? rec.tall_height);
    const lowHeight = Number(rec.lowHeight ?? rec.low_height);
    const depth = Number(rec.depth);
    const tallSide = (rec.tallSide ?? rec.tall_side) === 'right' ? 'right' : 'left';
    if (
      !(
        totalWidth > 0 &&
        tallWidth > 0 &&
        tallWidth < totalWidth &&
        tallHeight > 0 &&
        lowHeight > 0 &&
        lowHeight < tallHeight &&
        depth > 0
      )
    ) {
      return null;
    }
    return {
      id: rec.id.trim(),
      name: rec.name.trim(),
      subtitle:
        typeof rec.subtitle === 'string'
          ? rec.subtitle.trim()
          : tallSide === 'left'
          ? 'Tall Left'
          : 'Tall Right (Mirrored)',
      type: 'l-shape',
      tallSide,
      totalWidth,
      tallWidth,
      tallHeight,
      lowHeight,
      depth,
    };
  }

  return null;
}

function insertShelfStmt(db: Database.Database) {
  return db.prepare(`
    INSERT INTO shelves (
      id, name, subtitle, type, width, height,
      tall_side, total_width, tall_width, tall_height, low_height, depth, sort_order
    ) VALUES (
      @id, @name, @subtitle, @type, @width, @height,
      @tall_side, @total_width, @tall_width, @tall_height, @low_height, @depth, @sort_order
    )
  `);
}

function shelfToParams(shelf: Shelf, sortOrder: number) {
  if (shelf.type === 'rect') {
    return {
      id: shelf.id,
      name: shelf.name,
      subtitle: shelf.subtitle ?? null,
      type: 'rect',
      width: shelf.width,
      height: shelf.height,
      tall_side: null,
      total_width: null,
      tall_width: null,
      tall_height: null,
      low_height: null,
      depth: shelf.depth,
      sort_order: sortOrder,
    };
  }
  return {
    id: shelf.id,
    name: shelf.name,
    subtitle: shelf.subtitle ?? null,
    type: 'l-shape',
    width: null,
    height: null,
    tall_side: shelf.tallSide,
    total_width: shelf.totalWidth,
    tall_width: shelf.tallWidth,
    tall_height: shelf.tallHeight,
    low_height: shelf.lowHeight,
    depth: shelf.depth,
    sort_order: sortOrder,
  };
}

export function initDatabase(customDbPath?: string): Database.Database {
  const dbPath = path.resolve(customDbPath || process.env.DB_PATH || './data/library.db');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  db.exec(`
    CREATE TABLE IF NOT EXISTS shelves (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      subtitle TEXT,
      type TEXT NOT NULL CHECK(type IN ('rect', 'l-shape')),
      width REAL,
      height REAL,
      tall_side TEXT CHECK(tall_side IN ('left', 'right')),
      total_width REAL,
      tall_width REAL,
      tall_height REAL,
      low_height REAL,
      depth REAL NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS books (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      color TEXT NOT NULL,
      height REAL NOT NULL,
      width REAL NOT NULL,
      depth REAL NOT NULL,
      reading_status TEXT NOT NULL DEFAULT 'unread' CHECK(reading_status IN ('unread', 'reading', 'finished')),
      started_at TEXT,
      finished_at TEXT,
      loaned_to TEXT,
      loaned_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS placements (
      book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
      shelf_id TEXT NOT NULL REFERENCES shelves(id) ON DELETE CASCADE,
      x REAL NOT NULL,
      y REAL NOT NULL,
      rotated INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
      type TEXT NOT NULL DEFAULT 'note' CHECK(type IN ('note', 'quote', 'thought')),
      content TEXT NOT NULL,
      page_number TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_placements_shelf_id ON placements(shelf_id);
    CREATE INDEX IF NOT EXISTS idx_notes_book_id ON notes(book_id);
  `);

  runInitialMigrationIfEmpty(db, dbPath);
  return db;
}

function runInitialMigrationIfEmpty(db: Database.Database, dbPath: string): void {
  const shelfCount = (db.prepare('SELECT COUNT(*) as count FROM shelves').get() as { count: number }).count;
  const bookCount = (db.prepare('SELECT COUNT(*) as count FROM books').get() as { count: number }).count;

  if (shelfCount > 0 || bookCount > 0) {
    return;
  }

  const candidatePaths = [
    path.join(path.dirname(dbPath), 'library.json'),
    path.resolve(process.cwd(), 'data', 'library.json'),
  ];

  const legacyPath = candidatePaths.find((p) => fs.existsSync(p));
  if (legacyPath) {
    try {
      const raw = fs.readFileSync(legacyPath, 'utf8');
      const parsed = JSON.parse(raw);
      const result = importFullBackup(db, parsed);
      console.log(
        `[DB] Migrated ${result.shelvesCount} shelves, ${result.booksCount} books, ${result.placementsCount} placements, and ${result.notesCount} notes from ${legacyPath}`
      );
      return;
    } catch (err) {
      console.error(`[DB] Failed to migrate legacy library.json at ${legacyPath}:`, err);
    }
  }

  // Brand-new empty installation: seed default shelves
  const insertShelf = insertShelfStmt(db);
  const tx = db.transaction(() => {
    DEFAULT_SHELVES.forEach((shelf, idx) => {
      insertShelf.run(shelfToParams(shelf, idx));
    });
  });
  tx();
  console.log(`[DB] Seeded ${DEFAULT_SHELVES.length} default shelves into fresh SQLite database.`);
}

export function getAllShelves(db: Database.Database): Shelf[] {
  const rows = db
    .prepare('SELECT * FROM shelves ORDER BY sort_order ASC, id ASC')
    .all() as ShelfRow[];
  return rows.map(rowToShelf);
}

export function getAllBooks(db: Database.Database): Book[] {
  const rows = db
    .prepare('SELECT * FROM books ORDER BY rowid ASC')
    .all() as BookRow[];
  return rows.map(rowToBook);
}

export function getBookById(db: Database.Database, bookId: string): Book | null {
  const row = db
    .prepare('SELECT * FROM books WHERE id = ?')
    .get(bookId) as BookRow | undefined;
  return row ? rowToBook(row) : null;
}

export function getAllPlacements(db: Database.Database): Placement[] {
  const rows = db
    .prepare('SELECT * FROM placements ORDER BY shelf_id ASC, y ASC, x ASC')
    .all() as PlacementRow[];
  return rows.map(rowToPlacement);
}

export function getAllNotes(db: Database.Database, bookId?: string): BookNote[] {
  if (bookId) {
    const rows = db
      .prepare('SELECT * FROM notes WHERE book_id = ? ORDER BY created_at DESC, rowid DESC')
      .all(bookId) as NoteRow[];
    return rows.map(rowToNote);
  }
  const rows = db
    .prepare('SELECT * FROM notes ORDER BY created_at DESC, rowid DESC')
    .all() as NoteRow[];
  return rows.map(rowToNote);
}

export function getFullLibrary(db: Database.Database): FullLibraryResponse {
  return {
    version: 2,
    shelves: getAllShelves(db),
    books: getAllBooks(db),
    placements: getAllPlacements(db),
    notes: getAllNotes(db),
  };
}

export function searchLibrary(db: Database.Database, query: string): SearchMatch[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [];

  const books = getAllBooks(db);
  const notes = getAllNotes(db);
  const notesByBook = new Map<string, BookNote[]>();
  for (const n of notes) {
    const list = notesByBook.get(n.book_id) ?? [];
    list.push(n);
    notesByBook.set(n.book_id, list);
  }

  const matches: SearchMatch[] = [];
  for (const book of books) {
    const matchedTitle = book.title.toLocaleLowerCase().includes(needle);
    const bookNotes = notesByBook.get(book.id) ?? [];
    const matchingNotes: SearchMatch['matchingNotes'] = [];

    for (const note of bookNotes) {
      const lower = note.content.toLocaleLowerCase();
      const idx = lower.indexOf(needle);
      if (idx !== -1) {
        const start = Math.max(0, idx - 36);
        const end = Math.min(note.content.length, idx + needle.length + 64);
        const prefix = start > 0 ? '…' : '';
        const suffix = end < note.content.length ? '…' : '';
        matchingNotes.push({
          id: note.id,
          type: note.type,
          page_number: note.page_number,
          snippet: `${prefix}${note.content.slice(start, end).trim()}${suffix}`,
        });
      }
    }

    if (matchedTitle || matchingNotes.length > 0) {
      matches.push({
        bookId: book.id,
        matchedTitle,
        matchingNotes,
      });
    }
  }

  return matches;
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
  const existing = getBookById(db, bookId);
  if (!existing) return null;

  const readingStatus =
    input.reading_status !== undefined
      ? normalizeReadingStatus(input.reading_status)
      : existing.reading_status;
  const startedAt =
    input.started_at !== undefined
      ? normalizeOptionalDate(input.started_at)
      : existing.started_at;
  const finishedAt =
    input.finished_at !== undefined
      ? normalizeOptionalDate(input.finished_at)
      : existing.finished_at;

  const updatedAt = nowIso();
  db.prepare(`
    UPDATE books
    SET reading_status = ?, started_at = ?, finished_at = ?, updated_at = ?
    WHERE id = ?
  `).run(readingStatus, startedAt, finishedAt, updatedAt, bookId);

  return getBookById(db, bookId);
}

export function updateBookLoan(
  db: Database.Database,
  bookId: string,
  input: {
    loaned_to?: unknown;
    loaned_at?: unknown;
  }
): Book | null {
  const existing = getBookById(db, bookId);
  if (!existing) return null;

  const loanedTo = normalizeOptionalText(input.loaned_to, 100);
  const loanedAt = loanedTo ? normalizeOptionalDate(input.loaned_at) : null;
  const updatedAt = nowIso();

  db.prepare(`
    UPDATE books
    SET loaned_to = ?, loaned_at = ?, updated_at = ?
    WHERE id = ?
  `).run(loanedTo, loanedAt, updatedAt, bookId);

  return getBookById(db, bookId);
}

export function createNote(
  db: Database.Database,
  bookId: string,
  input: {
    type?: unknown;
    content?: unknown;
    page_number?: unknown;
  }
): BookNote | null {
  const existing = getBookById(db, bookId);
  if (!existing) return null;

  const content = typeof input.content === 'string' ? input.content.trim() : '';
  if (!content) {
    throw new Error('Note content cannot be empty');
  }

  const id = generateServerId('note');
  const type = normalizeNoteType(input.type);
  const pageNumber = normalizeOptionalText(input.page_number, 32);
  const ts = nowIso();

  db.prepare(`
    INSERT INTO notes (id, book_id, type, content, page_number, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, bookId, type, content, pageNumber, ts, ts);

  const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(id) as NoteRow;
  return rowToNote(row);
}

export function updateNote(
  db: Database.Database,
  noteId: string,
  input: {
    type?: unknown;
    content?: unknown;
    page_number?: unknown;
  }
): BookNote | null {
  const existing = db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId) as NoteRow | undefined;
  if (!existing) return null;

  const content =
    input.content !== undefined
      ? typeof input.content === 'string'
        ? input.content.trim()
        : ''
      : existing.content;
  if (!content) {
    throw new Error('Note content cannot be empty');
  }

  const type = input.type !== undefined ? normalizeNoteType(input.type) : existing.type;
  const pageNumber =
    input.page_number !== undefined
      ? normalizeOptionalText(input.page_number, 32)
      : existing.page_number;
  const updatedAt = nowIso();

  db.prepare(`
    UPDATE notes
    SET type = ?, content = ?, page_number = ?, updated_at = ?
    WHERE id = ?
  `).run(type, content, pageNumber, updatedAt, noteId);

  const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId) as NoteRow;
  return rowToNote(row);
}

export function deleteNote(db: Database.Database, noteId: string): boolean {
  const res = db.prepare('DELETE FROM notes WHERE id = ?').run(noteId);
  return res.changes > 0;
}

// ===== Admin Write Operations =====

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
): Book {
  const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : generateServerId('book');
  const title = input.title.trim();
  const color = normalizeHex(input.color);
  const ts = nowIso();

  db.prepare(`
    INSERT INTO books (
      id, title, color, height, width, depth,
      reading_status, started_at, finished_at, loaned_to, loaned_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'unread', NULL, NULL, NULL, NULL, ?, ?)
  `).run(id, title, color, input.height, input.width, input.depth, ts, ts);

  return getBookById(db, id)!;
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
): Book | null {
  const existing = getBookById(db, bookId);
  if (!existing) return null;

  const ts = nowIso();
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
    ts,
    bookId
  );

  return getBookById(db, bookId);
}

export function deleteBook(db: Database.Database, bookId: string): boolean {
  const res = db.prepare('DELETE FROM books WHERE id = ?').run(bookId);
  return res.changes > 0;
}

export function replacePlacements(db: Database.Database, rawPlacements: unknown[]): Placement[] {
  const validBookIds = new Set(
    (db.prepare('SELECT id FROM books').all() as { id: string }[]).map((r) => r.id)
  );
  const validShelfIds = new Set(
    (db.prepare('SELECT id FROM shelves').all() as { id: string }[]).map((r) => r.id)
  );

  const insertPlacement = db.prepare(`
    INSERT INTO placements (book_id, shelf_id, x, y, rotated)
    VALUES (?, ?, ?, ?, ?)
  `);

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM placements').run();
    const seen = new Set<string>();
    for (const p of rawPlacements) {
      if (!p || typeof p !== 'object') continue;
      const rec = p as Record<string, unknown>;
      const bookId = String(rec.bookId ?? rec.book_id ?? '');
      const shelfId = String(rec.shelfId ?? rec.shelf_id ?? '');
      if (!validBookIds.has(bookId) || !validShelfIds.has(shelfId) || seen.has(bookId)) continue;
      const x = Number(rec.x);
      const y = Number(rec.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const rotated =
        rec.rotated === true ||
        rec.rotated === 1 ||
        rec.orientation === 'horizontal'
          ? 1
          : 0;
      insertPlacement.run(bookId, shelfId, x, y, rotated);
      seen.add(bookId);
    }
  });

  tx();
  return getAllPlacements(db);
}

export function replaceShelves(
  db: Database.Database,
  rawShelves: unknown[],
  rawPlacements?: unknown[]
): { shelves: Shelf[]; placements: Placement[] } {
  const shelves: Shelf[] = [];
  const seenIds = new Set<string>();
  for (const s of rawShelves) {
    const clean = sanitizeShelfInput(s);
    if (clean && !seenIds.has(clean.id)) {
      shelves.push(clean);
      seenIds.add(clean.id);
    }
  }
  if (shelves.length === 0) {
    throw new Error('At least one valid shelf is required');
  }

  const upsertShelf = db.prepare(`
    INSERT INTO shelves (
      id, name, subtitle, type, width, height,
      tall_side, total_width, tall_width, tall_height, low_height, depth, sort_order
    ) VALUES (
      @id, @name, @subtitle, @type, @width, @height,
      @tall_side, @total_width, @tall_width, @tall_height, @low_height, @depth, @sort_order
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      subtitle = excluded.subtitle,
      type = excluded.type,
      width = excluded.width,
      height = excluded.height,
      tall_side = excluded.tall_side,
      total_width = excluded.total_width,
      tall_width = excluded.tall_width,
      tall_height = excluded.tall_height,
      low_height = excluded.low_height,
      depth = excluded.depth,
      sort_order = excluded.sort_order
  `);

  const tx = db.transaction(() => {
    shelves.forEach((shelf, idx) => {
      upsertShelf.run(shelfToParams(shelf, idx));
    });
    // Remove shelves no longer present
    const placeholders = shelves.map(() => '?').join(', ');
    db.prepare(`DELETE FROM shelves WHERE id NOT IN (${placeholders})`).run(
      ...shelves.map((s) => s.id)
    );
  });

  tx();

  if (Array.isArray(rawPlacements)) {
    replacePlacements(db, rawPlacements);
  }

  return {
    shelves: getAllShelves(db),
    placements: getAllPlacements(db),
  };
}

/**
 * Atomically syncs admin studio state (shelves, catalog books, placements)
 * while preserving reader metadata (reading_status, dates, loans, notes) for existing books.
 */
export function syncAdminState(
  db: Database.Database,
  payload: {
    shelves: unknown[];
    books: unknown[];
    placements: unknown[];
  }
): FullLibraryResponse {
  const shelves: Shelf[] = [];
  const shelfIds = new Set<string>();
  for (const s of payload.shelves) {
    const clean = sanitizeShelfInput(s);
    if (clean && !shelfIds.has(clean.id)) {
      shelves.push(clean);
      shelfIds.add(clean.id);
    }
  }
  if (shelves.length === 0) {
    throw new Error('At least one valid shelf is required');
  }

  const ts = nowIso();

  const upsertShelf = db.prepare(`
    INSERT INTO shelves (
      id, name, subtitle, type, width, height,
      tall_side, total_width, tall_width, tall_height, low_height, depth, sort_order
    ) VALUES (
      @id, @name, @subtitle, @type, @width, @height,
      @tall_side, @total_width, @tall_width, @tall_height, @low_height, @depth, @sort_order
    )
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      subtitle = excluded.subtitle,
      type = excluded.type,
      width = excluded.width,
      height = excluded.height,
      tall_side = excluded.tall_side,
      total_width = excluded.total_width,
      tall_width = excluded.tall_width,
      tall_height = excluded.tall_height,
      low_height = excluded.low_height,
      depth = excluded.depth,
      sort_order = excluded.sort_order
  `);

  const upsertBook = db.prepare(`
    INSERT INTO books (
      id, title, color, height, width, depth,
      reading_status, started_at, finished_at, loaned_to, loaned_at, created_at, updated_at
    ) VALUES (
      @id, @title, @color, @height, @width, @depth,
      @reading_status, @started_at, @finished_at, @loaned_to, @loaned_at, @created_at, @updated_at
    )
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      color = excluded.color,
      height = excluded.height,
      width = excluded.width,
      depth = excluded.depth,
      updated_at = excluded.updated_at
  `);

  const insertPlacement = db.prepare(`
    INSERT INTO placements (book_id, shelf_id, x, y, rotated)
    VALUES (?, ?, ?, ?, ?)
  `);

  const tx = db.transaction(() => {
    // 1. Upsert shelves and delete removed shelves
    shelves.forEach((shelf, idx) => {
      upsertShelf.run(shelfToParams(shelf, idx));
    });
    const shelfPlaceholders = shelves.map(() => '?').join(', ');
    db.prepare(`DELETE FROM shelves WHERE id NOT IN (${shelfPlaceholders})`).run(
      ...shelves.map((s) => s.id)
    );

    // 2. Upsert books (preserving reader fields on existing rows) and delete removed books
    const validBookIds: string[] = [];
    const seenBooks = new Set<string>();
    for (const rawBook of payload.books) {
      if (!rawBook || typeof rawBook !== 'object') continue;
      const rec = rawBook as Record<string, unknown>;
      const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : null;
      if (!id || seenBooks.has(id)) continue;
      const height = Number(rec.height);
      const width = Number(rec.width);
      const depth = Number(rec.depth);
      if (!(height > 0 && width > 0 && depth > 0)) continue;
      const title =
        typeof rec.title === 'string' && rec.title.trim()
          ? rec.title.trim().slice(0, 200)
          : 'Untitled Book';

      upsertBook.run({
        id,
        title,
        color: normalizeHex(rec.color),
        height,
        width,
        depth,
        reading_status: normalizeReadingStatus(rec.reading_status),
        started_at: normalizeOptionalDate(rec.started_at),
        finished_at: normalizeOptionalDate(rec.finished_at),
        loaned_to: normalizeOptionalText(rec.loaned_to, 100),
        loaned_at: normalizeOptionalDate(rec.loaned_at),
        created_at: typeof rec.created_at === 'string' && rec.created_at ? rec.created_at : ts,
        updated_at: ts,
      });

      seenBooks.add(id);
      validBookIds.push(id);
    }

    if (validBookIds.length === 0) {
      db.prepare('DELETE FROM books').run();
    } else {
      const bookPlaceholders = validBookIds.map(() => '?').join(', ');
      db.prepare(`DELETE FROM books WHERE id NOT IN (${bookPlaceholders})`).run(...validBookIds);
    }

    // 3. Replace placements
    db.prepare('DELETE FROM placements').run();
    const seenPlacements = new Set<string>();
    for (const rawPlacement of payload.placements) {
      if (!rawPlacement || typeof rawPlacement !== 'object') continue;
      const rec = rawPlacement as Record<string, unknown>;
      const bookId = String(rec.bookId ?? rec.book_id ?? '');
      const shelfId = String(rec.shelfId ?? rec.shelf_id ?? '');
      if (!seenBooks.has(bookId) || !shelfIds.has(shelfId) || seenPlacements.has(bookId)) {
        continue;
      }
      const x = Number(rec.x);
      const y = Number(rec.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const rotated =
        rec.rotated === true ||
        rec.rotated === 1 ||
        rec.orientation === 'horizontal'
          ? 1
          : 0;
      insertPlacement.run(bookId, shelfId, x, y, rotated);
      seenPlacements.add(bookId);
    }
  });

  tx();
  return getFullLibrary(db);
}

/**
 * Imports a full JSON backup (supports both v1 legacy library.json and v2 full SQLite backups including notes & reader status).
 */
export function importFullBackup(
  db: Database.Database,
  raw: unknown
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

  const ts = nowIso();
  const insertShelf = insertShelfStmt(db);
  const insertBook = db.prepare(`
    INSERT INTO books (
      id, title, color, height, width, depth,
      reading_status, started_at, finished_at, loaned_to, loaned_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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

  const rawBooks = obj.books;
  const rawPlacements = Array.isArray(obj.placements) ? obj.placements : [];
  const rawNotes = Array.isArray(obj.notes) ? obj.notes : [];

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM notes').run();
    db.prepare('DELETE FROM placements').run();
    db.prepare('DELETE FROM books').run();
    db.prepare('DELETE FROM shelves').run();

    shelves.forEach((shelf, idx) => {
      insertShelf.run(shelfToParams(shelf, idx));
    });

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
          ? rec.title.trim().slice(0, 200)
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
        rec.rotated === true ||
        rec.rotated === 1 ||
        rec.orientation === 'horizontal'
          ? 1
          : 0;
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
  });

  tx();

  return {
    shelvesCount: shelves.length,
    booksCount,
    placementsCount,
    notesCount,
    library: getFullLibrary(db),
  };
}

export function exportFullBackup(db: Database.Database) {
  return {
    ...getFullLibrary(db),
    exportedAt: nowIso(),
  };
}
