import type {
  Book,
  BookNote,
  LibraryState,
  NoteType,
  ReadingStatus,
} from '../types';

export class ApiError extends Error {
  status: number;
  protectUserWrites?: boolean;

  constructor(message: string, status: number, protectUserWrites?: boolean) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.protectUserWrites = protectUserWrites;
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
    throw new ApiError(
      message,
      res.status,
      typeof obj.protectUserWrites === 'boolean' ? obj.protectUserWrites : undefined
    );
  }

  return data as T;
}

export interface AuthStatus {
  authenticated: boolean;
  protectUserWrites: boolean;
  adminPasswordConfigured: boolean;
}

export async function fetchAuthStatus(): Promise<AuthStatus> {
  const res = await fetch('/api/auth/me', {
    cache: 'no-store',
    credentials: 'same-origin',
  });
  return parseJsonOrThrow<AuthStatus>(res);
}

export async function loginAdmin(password: string): Promise<{ ok: boolean; authenticated: boolean }> {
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
    credentials: 'same-origin',
  });
  return parseJsonOrThrow(res);
}

export async function fetchLibrary(): Promise<LibraryState> {
  const res = await fetch('/api/library', {
    cache: 'no-store',
    credentials: 'same-origin',
  });
  return parseJsonOrThrow<LibraryState>(res);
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

export async function deleteBookNote(noteId: string): Promise<{ ok: boolean; id: string }> {
  const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
  });
  return parseJsonOrThrow(res);
}

// ===== Admin Write API =====

let adminSaveQueue: Promise<void> = Promise.resolve();

export function syncAdminLibraryState(
  state: LibraryState,
  onStatus?: (status: 'saving' | 'saved' | 'error') => void,
  onUnauthorized?: () => void
): Promise<void> {
  onStatus?.('saving');
  const payload = JSON.stringify({
    shelves: state.shelves,
    books: state.books,
    placements: state.placements,
  });

  adminSaveQueue = adminSaveQueue
    .then(async () => {
      const res = await fetch('/api/admin/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: payload,
      });
      if (res.status === 401) {
        onStatus?.('error');
        onUnauthorized?.();
        return;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      onStatus?.('saved');
    })
    .catch(() => {
      onStatus?.('error');
    });

  return adminSaveQueue;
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

export async function importAdminBackup(rawPayload: unknown): Promise<{
  ok: boolean;
  shelvesCount: number;
  booksCount: number;
  placementsCount: number;
  notesCount: number;
  library: LibraryState;
}> {
  const res = await fetch('/api/admin/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(rawPayload),
  });
  return parseJsonOrThrow(res);
}
