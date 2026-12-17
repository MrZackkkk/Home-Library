import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { importFullBackup } from './backupRepo.js';
import { DEFAULT_SHELVES, upsertShelvesInTx } from './shelvesRepo.js';

export interface InitDatabaseOptions {
  dbPath?: string;
  /** Skip checking process.cwd()/data/library.json when tests want an isolated empty DB */
  skipCwdMigration?: boolean;
}

export function initDatabase(options?: string | InitDatabaseOptions): Database.Database {
  const opts: InitDatabaseOptions =
    typeof options === 'string' ? { dbPath: options } : options ?? {};

  const dbPath = path.resolve(opts.dbPath || process.env.DB_PATH || './data/library.db');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  db.exec(`
    CREATE TABLE IF NOT EXISTS library_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    INSERT OR IGNORE INTO library_meta (key, value) VALUES ('revision', '1');
    INSERT OR IGNORE INTO library_meta (key, value) VALUES ('layout_revision', '1');
    INSERT OR IGNORE INTO library_meta (key, value) VALUES ('metadata_revision', '1');

    CREATE TABLE IF NOT EXISTS revoked_tokens (
      jti TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires_at ON revoked_tokens(expires_at);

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
      deleted_at TEXT DEFAULT NULL,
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

  runSchemaMigrations(db);
  runInitialMigrationIfEmpty(db, dbPath, Boolean(opts.skipCwdMigration));
  return db;
}

/**
 * Idempotent upgrades for existing SQLite databases created prior to soft-delete / revision support.
 */
function runSchemaMigrations(db: Database.Database): void {
  const columns = db.prepare('PRAGMA table_info(books)').all() as { name: string }[];
  const hasDeletedAt = columns.some((c) => c.name === 'deleted_at');
  if (!hasDeletedAt) {
    db.exec('ALTER TABLE books ADD COLUMN deleted_at TEXT DEFAULT NULL');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_books_deleted_at ON books(deleted_at)');

  // Migrate existing single revision key to layout_revision if needed
  const layoutRow = db
    .prepare("SELECT value FROM library_meta WHERE key = 'layout_revision'")
    .get() as { value: string } | undefined;
  const legacyRow = db
    .prepare("SELECT value FROM library_meta WHERE key = 'revision'")
    .get() as { value: string } | undefined;
  if (!layoutRow && legacyRow) {
    db.prepare(
      "INSERT OR REPLACE INTO library_meta (key, value) VALUES ('layout_revision', ?)"
    ).run(legacyRow.value);
  }
  db.prepare(
    "INSERT OR IGNORE INTO library_meta (key, value) VALUES ('metadata_revision', '1')"
  ).run();

  // Prune any already-expired revoked session tokens on startup
  db.prepare('DELETE FROM revoked_tokens WHERE expires_at <= ?').run(Date.now());
}

function runInitialMigrationIfEmpty(
  db: Database.Database,
  dbPath: string,
  skipCwdMigration: boolean
): void {
  const shelfCount = (
    db.prepare('SELECT COUNT(*) as count FROM shelves').get() as { count: number }
  ).count;
  const bookCount = (
    db.prepare('SELECT COUNT(*) as count FROM books').get() as { count: number }
  ).count;

  if (shelfCount > 0 || bookCount > 0) {
    return;
  }

  const candidatePaths = [path.join(path.dirname(dbPath), 'library.json')];
  if (!skipCwdMigration) {
    candidatePaths.push(path.resolve(process.cwd(), 'data', 'library.json'));
  }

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

  // Brand-new empty database: seed default shelves only (never inject sample books on error)
  const tx = db.transaction(() => {
    upsertShelvesInTx(db, DEFAULT_SHELVES);
  });
  tx();
  console.log(`[DB] Seeded ${DEFAULT_SHELVES.length} default shelves into fresh SQLite database.`);
}
