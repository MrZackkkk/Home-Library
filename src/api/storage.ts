import { DEFAULT_LIBRARY_STATE, normalizeHex } from '../engine/defaults';
import { settleShelfPlacements } from '../engine/physics';
import type { Book, LibraryState, Placement, Shelf } from '../types';

const LS_KEY = 'shelfscale_library_backup_v1';

let pendingSaveQueue: Promise<void> = Promise.resolve();

export function validateAndSanitizeLibraryState(raw: unknown): LibraryState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.shelves) || !Array.isArray(obj.books)) return null;

  const shelves: Shelf[] = [];
  for (const s of obj.shelves) {
    if (!s || typeof s !== 'object') continue;
    const rec = s as Record<string, unknown>;
    if (typeof rec.id !== 'string' || typeof rec.name !== 'string') continue;

    if (rec.type === 'rect') {
      const width = Number(rec.width);
      const height = Number(rec.height);
      const depth = Number(rec.depth);
      if (!(width > 0 && height > 0 && depth > 0)) continue;
      shelves.push({
        id: rec.id,
        name: rec.name,
        subtitle: typeof rec.subtitle === 'string' ? rec.subtitle : 'Rectangular',
        type: 'rect',
        width,
        height,
        depth,
      });
    } else if (rec.type === 'l-shape') {
      const totalWidth = Number(rec.totalWidth);
      const tallWidth = Number(rec.tallWidth);
      const tallHeight = Number(rec.tallHeight);
      const lowHeight = Number(rec.lowHeight);
      const depth = Number(rec.depth);
      const tallSide = rec.tallSide === 'right' ? 'right' : 'left';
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
        continue;
      }
      shelves.push({
        id: rec.id,
        name: rec.name,
        subtitle:
          typeof rec.subtitle === 'string'
            ? rec.subtitle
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
      });
    }
  }

  if (shelves.length === 0) return null;

  const books: Book[] = [];
  const bookIds = new Set<string>();
  for (const b of obj.books) {
    if (!b || typeof b !== 'object') continue;
    const rec = b as Record<string, unknown>;
    if (typeof rec.id !== 'string' || bookIds.has(rec.id)) continue;
    const height = Number(rec.height);
    const width = Number(rec.width);
    const depth = Number(rec.depth);
    if (!(height > 0 && width > 0 && depth > 0)) continue;
    const color =
      typeof rec.color === 'string' ? normalizeHex(rec.color) ?? '#3A4E8C' : '#3A4E8C';
    books.push({
      id: rec.id,
      title: typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim() : 'Untitled Book',
      color,
      height,
      width,
      depth,
    });
    bookIds.add(rec.id);
  }

  const shelfIds = new Set(shelves.map((s) => s.id));
  const rawPlacements = Array.isArray(obj.placements) ? obj.placements : [];
  const seenPlacementBooks = new Set<string>();
  let placements: Placement[] = [];

  for (const p of rawPlacements) {
    if (!p || typeof p !== 'object') continue;
    const rec = p as Record<string, unknown>;
    if (
      typeof rec.bookId !== 'string' ||
      typeof rec.shelfId !== 'string' ||
      !bookIds.has(rec.bookId) ||
      !shelfIds.has(rec.shelfId) ||
      seenPlacementBooks.has(rec.bookId)
    ) {
      continue;
    }
    const x = Number(rec.x);
    const y = Number(rec.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const orientation = rec.orientation === 'horizontal' ? 'horizontal' : 'vertical';
    placements.push({
      bookId: rec.bookId,
      shelfId: rec.shelfId,
      x,
      y,
      orientation,
    });
    seenPlacementBooks.add(rec.bookId);
  }

  // Ensure imported placements respect gravity & shelf boundaries cleanly
  const bookMap = new Map(books.map((b) => [b.id, b]));
  for (const shelf of shelves) {
    const res = settleShelfPlacements(shelf, placements, bookMap);
    placements = res.placements;
  }

  return {
    version: typeof obj.version === 'number' ? obj.version : 1,
    shelves,
    books,
    placements,
  };
}

export async function loadLibraryState(): Promise<{
  state: LibraryState;
  source: 'file' | 'localStorage' | 'default';
}> {
  try {
    const res = await fetch('/api/library', { cache: 'no-store' });
    if (res.ok) {
      const json = await res.json();
      const valid = validateAndSanitizeLibraryState(json);
      if (valid) {
        try {
          localStorage.setItem(LS_KEY, JSON.stringify(valid));
        } catch {
          // ignore localStorage quota errors
        }
        return { state: valid, source: 'file' };
      }
    }
  } catch {
    // Fall back to localStorage if API middleware is unavailable
  }

  try {
    const cached = localStorage.getItem(LS_KEY);
    if (cached) {
      const valid = validateAndSanitizeLibraryState(JSON.parse(cached));
      if (valid) return { state: valid, source: 'localStorage' };
    }
  } catch {
    // ignore
  }

  return { state: DEFAULT_LIBRARY_STATE, source: 'default' };
}

export function persistLibraryState(
  state: LibraryState,
  onStatus?: (status: 'saving' | 'saved' | 'error') => void
): Promise<void> {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }

  onStatus?.('saving');
  const payload = JSON.stringify(state);

  pendingSaveQueue = pendingSaveQueue
    .then(async () => {
      const res = await fetch('/api/library', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      onStatus?.('saved');
    })
    .catch(() => {
      onStatus?.('error');
    });

  return pendingSaveQueue;
}
