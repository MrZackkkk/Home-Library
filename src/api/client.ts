import type {
  Book,
  BookNote,
  DeletedBookSummary,
  LibraryState,
  NoteType,
  Placement,
  ReadingStatus,
  Shelf,
  ShelfPlacementsUpdate,
} from '../types';

export class ApiError extends Error {
  status: number;
  code?: string;
  currentRevision?: number;
  protectUserWrites?: boolean;

  constructor(
    message: string,
    status: number,
    extra?: {
      code?: string;
      currentRevision?: number;
      protectUserWrites?: boolean;
    }
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = extra?.code;
    this.currentRevision = extra?.currentRevision;
    this.protectUserWrites = extra?.protectUserWrites;
  }
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // ignore non-json
  }

  if (!res.ok) {
    const obj = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
    const message =
      typeof obj.error === 'string' ? obj.error : `Request failed (HTTP ${res.status})`;
    throw new ApiError(message, res.status, {
      code: typeof obj.code === 'string' ? obj.code : undefined,
      currentRevision:
        typeof obj.currentRevision === 'number' ? obj.currentRevision : undefined,
      protectUserWrites:
        typeof obj.protectUserWrites === 'boolean' ? obj.protectUserWrites : undefined,
    });
  }

  return data as T;
}

export interface AuthStatus {
  authenticated: boolean;
  protectUserWrites: boolean;
  publicPrivateFields: boolean;
  adminPasswordConfigured: boolean;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const res = await fetch('/api/auth/me', {
    cache: 'no-store',
    credentials: 'same-origin',
  });
  return parseJsonOrThrow<AuthStatus>(res);
}

export async function loginAdmin(
  password: string
): Promise<{ ok: boolean; authenticated: boolean }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ password }),
  });
  return parseJsonOrThrow(res);
}

export async function logoutAdmin(): Promise<{ ok: boolean; authenticated: boolean }> {
  const res = await fetch('/api/auth/logout', {
    method: 'POST',
    headers: { 'X-Requested-With': 'ShelfScale' },
    credentials: 'same-origin',
  });
  const data = await parseJsonOrThrow<{ ok: boolean; authenticated: boolean }>(res);
  if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_API_CACHE' });
  }
  return data;
}

export async function fetchLibraryWithMeta(): Promise<{
  library: LibraryState;
  fromOfflineCache: boolean;
}> {
  const res = await fetch('/api/library', {
    cache: 'no-store',
    credentials: 'same-origin',
  });
  const fromOfflineCache = res.headers.get('X-ShelfScale-Offline') === '1';
  const library = await parseJsonOrThrow<LibraryState>(res);
  return { library, fromOfflineCache };
}

export async function fetchLibrary(): Promise<LibraryState> {
  const { library } = await fetchLibraryWithMeta();
  return library;
}

// ===== Reader Write API =====

export async function updateBookReading(
  bookId: string,
  payload: {
    reading_status?: ReadingStatus;
    started_at?: string | null;
    finished_at?: string | null;
  }
): Promise<Book> {
  const res = await fetch(`/api/books/${encodeURIComponent(bookId)}/reading`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<Book>(res);
}

export async function updateBookLoan(
  bookId: string,
  payload: {
    loaned_to: string | null;
    loaned_at: string | null;
  }
): Promise<Book> {
  const res = await fetch(`/api/books/${encodeURIComponent(bookId)}/loan`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<Book>(res);
}

export async function createBookNote(
  bookId: string,
  payload: {
    type: NoteType;
    content: string;
    page_number?: string | null;
  }
): Promise<BookNote> {
  const res = await fetch(`/api/books/${encodeURIComponent(bookId)}/notes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<BookNote>(res);
}

export async function updateBookNote(
  noteId: string,
  payload: {
    type?: NoteType;
    content?: string;
    page_number?: string | null;
  }
): Promise<BookNote> {
  const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<BookNote>(res);
}

export async function deleteBookNote(
  noteId: string
): Promise<{ ok: boolean; id: string; revision: number }> {
  const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
  });
  return parseJsonOrThrow(res);
}

// ===== Granular Admin Write API (Optimistic Concurrency via baseRevision) =====

export interface BookCatalogInput {
  id?: string;
  title: string;
  color: string;
  height: number;
  width: number;
  depth: number;
}

export async function createAdminBook(
  input: BookCatalogInput,
  baseRevision: number
): Promise<{ book: Book; revision: number }> {
  const res = await fetch('/api/admin/books', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Base-Revision': String(baseRevision),
    },
    credentials: 'same-origin',
    body: JSON.stringify({ ...input, baseRevision }),
  });
  return parseJsonOrThrow(res);
}

export async function updateAdminBook(
  bookId: string,
  input: BookCatalogInput,
  baseRevision: number,
  affectedShelves?: ShelfPlacementsUpdate[]
): Promise<{ book: Book; placements: Placement[]; revision: number }> {
  const res = await fetch(`/api/admin/books/${encodeURIComponent(bookId)}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Base-Revision': String(baseRevision),
    },
    credentials: 'same-origin',
    body: JSON.stringify({ ...input, baseRevision, affectedShelves }),
  });
  return parseJsonOrThrow(res);
}

export async function softDeleteAdminBook(
  bookId: string,
  baseRevision: number,
  affectedShelves?: ShelfPlacementsUpdate[]
): Promise<{ ok: boolean; id: string; placements: Placement[]; revision: number }> {
  const res = await fetch(`/api/admin/books/${encodeURIComponent(bookId)}`, {
    method: 'DELETE',
    headers: {
      'Content-Type': 'application/json',
      'X-Base-Revision': String(baseRevision),
    },
    credentials: 'same-origin',
    body: JSON.stringify({ baseRevision, affectedShelves }),
  });
  return parseJsonOrThrow(res);
}

export async function restoreAdminBook(
  bookId: string,
  baseRevision: number,
  options?: {
    placement?: Placement | null;
    affectedShelves?: ShelfPlacementsUpdate[];
  }
): Promise<{ book: Book; placements: Placement[]; notes: BookNote[]; revision: number }> {
  const res = await fetch(`/api/admin/books/${encodeURIComponent(bookId)}/restore`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Base-Revision': String(baseRevision),
    },
    credentials: 'same-origin',
    body: JSON.stringify({
      baseRevision,
      placement: options?.placement ?? null,
      affectedShelves: options?.affectedShelves,
    }),
  });
  return parseJsonOrThrow(res);
}

export async function setAdminBookPlacement(
  bookId: string,
  baseRevision: number,
  options: {
    placement: Placement | null;
    affectedShelves?: ShelfPlacementsUpdate[];
  }
): Promise<{ ok: boolean; placements: Placement[]; revision: number }> {
  const res = await fetch(`/api/admin/books/${encodeURIComponent(bookId)}/placement`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Base-Revision': String(baseRevision),
    },
    credentials: 'same-origin',
    body: JSON.stringify({
      baseRevision,
      placement: options.placement,
      affectedShelves: options.affectedShelves,
    }),
  });
  return parseJsonOrThrow(res);
}

export async function updateAdminShelves(
  shelves: Shelf[],
  placements: Placement[],
  baseRevision: number
): Promise<{ ok: boolean; shelves: Shelf[]; placements: Placement[]; revision: number }> {
  const res = await fetch('/api/admin/shelves', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Base-Revision': String(baseRevision),
    },
    credentials: 'same-origin',
    body: JSON.stringify({ shelves, placements, baseRevision }),
  });
  return parseJsonOrThrow(res);
}

export async function replaceAdminShelfPlacements(
  shelfId: string,
  placements: Placement[],
  baseRevision: number
): Promise<{ ok: boolean; placements: Placement[]; revision: number }> {
  const res = await fetch(
    `/api/admin/shelves/${encodeURIComponent(shelfId)}/placements`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Base-Revision': String(baseRevision),
      },
      credentials: 'same-origin',
      body: JSON.stringify({ placements, baseRevision }),
    }
  );
  return parseJsonOrThrow(res);
}

export async function fetchAdminTrash(): Promise<{ books: DeletedBookSummary[] }> {
  const res = await fetch('/api/admin/trash', {
    cache: 'no-store',
    credentials: 'same-origin',
  });
  return parseJsonOrThrow(res);
}

export async function purgeAdminBook(
  bookId: string,
  baseRevision: number
): Promise<{ ok: boolean; id: string; revision: number }> {
  const res = await fetch(
    `/api/admin/books/${encodeURIComponent(bookId)}?permanent=true`,
    {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'X-Base-Revision': String(baseRevision),
      },
      credentials: 'same-origin',
      body: JSON.stringify({ baseRevision }),
    }
  );
  return parseJsonOrThrow(res);
}

export async function fetchAdminExportJson(): Promise<{ filename: string; content: string }> {
  const res = await fetch('/api/admin/export', {
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (!res.ok) {
    throw new ApiError(`Export failed (HTTP ${res.status})`, res.status);
  }
  const content = await res.text();
  const dateTag = new Date().toISOString().slice(0, 10);
  return {
    filename: `shelfscale-backup-${dateTag}.json`,
    content,
  };
}

export async function importAdminBackup(
  rawPayload: unknown,
  baseRevision: number
): Promise<{
  ok: boolean;
  shelvesCount: number;
  booksCount: number;
  placementsCount: number;
  notesCount: number;
  library: LibraryState;
}> {
  const res = await fetch('/api/admin/import', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Base-Revision': String(baseRevision),
    },
    credentials: 'same-origin',
    body: JSON.stringify({ baseRevision, backup: rawPayload }),
  });
  return parseJsonOrThrow(res);
}
