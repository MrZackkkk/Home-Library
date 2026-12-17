import type Database from 'better-sqlite3';
import type { Placement, Shelf } from '../types.js';
import { assertLayoutRevision, bumpLayoutRevision } from './revision.js';
import {
  getAllPlacements,
  replacePlacementsInTx,
  validateShelvesInTx,
} from './booksRepo.js';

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

export function sanitizeShelfInput(raw: unknown): Shelf | null {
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

/**
 * Single reusable shelf upsert helper used across seeding, imports, and shelf dimension edits.
 */
export function upsertShelvesInTx(db: Database.Database, shelves: Shelf[]): void {
  const stmt = db.prepare(`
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

  shelves.forEach((shelf, idx) => {
    stmt.run(shelfToParams(shelf, idx));
  });
}

export function getAllShelves(db: Database.Database): Shelf[] {
  const rows = db
    .prepare('SELECT * FROM shelves ORDER BY sort_order ASC, id ASC')
    .all() as ShelfRow[];
  return rows.map(rowToShelf);
}

export function replaceShelves(
  db: Database.Database,
  rawShelves: unknown[],
  baseRevision: number,
  rawPlacements?: unknown[]
): { shelves: Shelf[]; placements: Placement[]; revision: number; layoutRevision: number } {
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

  let layoutRevision = 0;
  const tx = db.transaction(() => {
    assertLayoutRevision(db, baseRevision);
    upsertShelvesInTx(db, shelves);
    const placeholders = shelves.map(() => '?').join(', ');
    db.prepare(`DELETE FROM shelves WHERE id NOT IN (${placeholders})`).run(
      ...shelves.map((s) => s.id)
    );

    if (Array.isArray(rawPlacements)) {
      replacePlacementsInTx(db, rawPlacements);
    } else {
      validateShelvesInTx(db);
    }
    layoutRevision = bumpLayoutRevision(db);
  });

  tx();

  return {
    shelves: getAllShelves(db),
    placements: getAllPlacements(db),
    revision: layoutRevision,
    layoutRevision,
  };
}
