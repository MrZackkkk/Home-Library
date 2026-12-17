import type Database from 'better-sqlite3';

export class RevisionConflictError extends Error {
  readonly code = 'REVISION_CONFLICT';
  readonly currentRevision: number;
  readonly expectedRevision: number;

  constructor(expectedRevision: number, currentRevision: number) {
    super(
      `Library layout was updated elsewhere (expected layout revision ${expectedRevision}, current layout revision ${currentRevision}).`
    );
    this.name = 'RevisionConflictError';
    this.expectedRevision = expectedRevision;
    this.currentRevision = currentRevision;
  }
}

function readMetaInt(db: Database.Database, key: string): number {
  const row = db
    .prepare('SELECT value FROM library_meta WHERE key = ?')
    .get(key) as { value: string } | undefined;
  const parsed = row ? Number.parseInt(row.value, 10) : 1;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function writeMetaInt(db: Database.Database, key: string, value: number): void {
  db.prepare(
    `INSERT INTO library_meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(key, String(value));
}

/**
 * Layout revision tracks shelf, catalog, and placement mutations (Admin Studio writes).
 */
export function getLayoutRevision(db: Database.Database): number {
  const row = db
    .prepare("SELECT value FROM library_meta WHERE key = 'layout_revision'")
    .get() as { value: string } | undefined;
  if (row) {
    const parsed = Number.parseInt(row.value, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return readMetaInt(db, 'revision');
}

export function assertLayoutRevision(db: Database.Database, baseRevision: number): number {
  const current = getLayoutRevision(db);
  if (!Number.isInteger(baseRevision) || baseRevision !== current) {
    throw new RevisionConflictError(baseRevision, current);
  }
  return current;
}

export function bumpLayoutRevision(db: Database.Database): number {
  const next = getLayoutRevision(db) + 1;
  writeMetaInt(db, 'layout_revision', next);
  // Keep legacy 'revision' key mirrored to layout_revision for backward compatibility
  writeMetaInt(db, 'revision', next);
  return next;
}

/**
 * Metadata revision tracks reader annotations, reading statuses, dates, and loan changes.
 * Mutating reader metadata does NOT increment layoutRevision.
 */
export function getMetadataRevision(db: Database.Database): number {
  return readMetaInt(db, 'metadata_revision');
}

export function bumpMetadataRevision(db: Database.Database): number {
  const next = getMetadataRevision(db) + 1;
  writeMetaInt(db, 'metadata_revision', next);
  return next;
}

// Backward-compatible aliases (all point to layoutRevision)
export const getRevision = getLayoutRevision;
export const assertBaseRevision = assertLayoutRevision;
export const bumpRevision = bumpLayoutRevision;
