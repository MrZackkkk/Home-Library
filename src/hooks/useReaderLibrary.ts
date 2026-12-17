import { useCallback, useEffect, useMemo, useState } from 'react';
import { fetchAuthStatus, fetchLibraryWithMeta } from '../api/client';
import { MIN_PX_PER_CM } from '../engine/defaults';
import { getShelfBounds } from '../engine/physics';
import type {
  Book,
  BookNote,
  LibraryState,
  ReadingStatus,
  Shelf,
} from '../types';

export type StatusFilter = 'all' | ReadingStatus;

export interface MatchingNoteSnippet {
  id: string;
  type: BookNote['type'];
  page_number: string | null;
  snippet: string;
}

function buildNoteSnippet(content: string, needle: string): string {
  const lower = content.toLocaleLowerCase();
  const idx = lower.indexOf(needle);
  if (idx === -1) return content.slice(0, 100);
  const start = Math.max(0, idx - 32);
  const end = Math.min(content.length, idx + needle.length + 68);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < content.length ? '…' : '';
  return `${prefix}${content.slice(start, end).trim()}${suffix}`;
}

export function computeAutoMobileScale(shelves: Shelf[]): number {
  if (typeof window === 'undefined') return 12;
  const vw = window.innerWidth;
  if (vw >= 900) return 14;
  const widest = Math.max(...shelves.map((s) => getShelfBounds(s).totalWidth), 45);
  const fitted = Math.floor((vw - 108) / widest);
  return Math.max(MIN_PX_PER_CM, Math.min(14, fitted));
}

export function useReaderLibrary() {
  const [library, setLibrary] = useState<LibraryState | null>(null);
  const [fromOfflineCache, setFromOfflineCache] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pxPerCm, setPxPerCm] = useState<number>(12);

  const [authInfo, setAuthInfo] = useState<{
    authenticated: boolean;
    protectUserWrites: boolean;
    publicPrivateFields: boolean;
  }>({
    authenticated: false,
    protectUserWrites: true,
    publicPrivateFields: false,
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [shelfFilter, setShelfFilter] = useState<string>('all');
  const [onlyHasNotes, setOnlyHasNotes] = useState(false);
  const [onlyLoaned, setOnlyLoaned] = useState(false);

  const loadAll = useCallback(async (updateScale = false) => {
    try {
      const [{ library: lib, fromOfflineCache: offline }, auth] = await Promise.all([
        fetchLibraryWithMeta(),
        fetchAuthStatus().catch(() => null),
      ]);
      setLibrary(lib);
      setFromOfflineCache(offline);
      if (updateScale) {
        setPxPerCm(computeAutoMobileScale(lib.shelves));
      }
      if (auth) {
        setAuthInfo({
          authenticated: auth.authenticated,
          protectUserWrites: auth.protectUserWrites,
          publicPrivateFields: auth.publicPrivateFields,
        });
      }
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load library');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(true);
  }, [loadAll]);

  const handleUnlocked = useCallback(() => {
    // Re-fetch library after login so private notes & loan fields load immediately
    void loadAll(false);
  }, [loadAll]);

  const shelves = library?.shelves ?? [];
  const books = library?.books ?? [];
  const placements = library?.placements ?? [];
  const notes = library?.notes ?? [];
  const privateFieldsHidden = Boolean(library?.privateFieldsHidden);

  const bookMap = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);
  const shelfMap = useMemo(() => new Map(shelves.map((s) => [s.id, s])), [shelves]);
  const placementByBookId = useMemo(
    () => new Map(placements.map((p) => [p.bookId, p])),
    [placements]
  );

  const notesByBookId = useMemo(() => {
    const map = new Map<string, BookNote[]>();
    for (const note of notes) {
      const list = map.get(note.book_id) ?? [];
      list.push(note);
      map.set(note.book_id, list);
    }
    return map;
  }, [notes]);

  const unplacedCount = useMemo(
    () => books.filter((b) => !placementByBookId.has(b.id)).length,
    [books, placementByBookId]
  );

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    statusFilter !== 'all' ||
    shelfFilter !== 'all' ||
    onlyHasNotes ||
    onlyLoaned;

  const { filteredBooks, matchedSnippetsByBook, matchedBookIds } = useMemo(() => {
    const needle = searchQuery.trim().toLocaleLowerCase();
    const snippets = new Map<string, MatchingNoteSnippet[]>();
    const result: Book[] = [];

    for (const book of books) {
      const placement = placementByBookId.get(book.id);
      const bookNotes = notesByBookId.get(book.id) ?? [];
      const status: ReadingStatus = book.reading_status ?? 'unread';

      if (statusFilter !== 'all' && status !== statusFilter) continue;
      if (onlyHasNotes && bookNotes.length === 0) continue;
      if (onlyLoaned && !book.loaned_to) continue;

      if (shelfFilter !== 'all') {
        if (shelfFilter === 'unplaced') {
          if (placement) continue;
        } else if (placement?.shelfId !== shelfFilter) {
          continue;
        }
      }

      if (needle) {
        const titleMatch = book.title.toLocaleLowerCase().includes(needle);
        const noteMatches: MatchingNoteSnippet[] = [];
        for (const n of bookNotes) {
          if (n.content.toLocaleLowerCase().includes(needle)) {
            noteMatches.push({
              id: n.id,
              type: n.type,
              page_number: n.page_number,
              snippet: buildNoteSnippet(n.content, needle),
            });
          }
        }
        if (!titleMatch && noteMatches.length === 0) continue;
        if (noteMatches.length > 0) {
          snippets.set(book.id, noteMatches);
        }
      }

      result.push(book);
    }

    return {
      filteredBooks: result,
      matchedSnippetsByBook: snippets,
      matchedBookIds: hasActiveFilters ? new Set(result.map((b) => b.id)) : null,
    };
  }, [
    books,
    hasActiveFilters,
    notesByBookId,
    onlyHasNotes,
    onlyLoaned,
    placementByBookId,
    searchQuery,
    shelfFilter,
    statusFilter,
  ]);

  const visibleShelves = useMemo(() => {
    if (shelfFilter === 'all' || shelfFilter === 'unplaced') return shelves;
    return shelves.filter((s) => s.id === shelfFilter);
  }, [shelfFilter, shelves]);

  const clearAllFilters = useCallback(() => {
    setSearchQuery('');
    setStatusFilter('all');
    setShelfFilter('all');
    setOnlyHasNotes(false);
    setOnlyLoaned(false);
  }, []);

  const handleBookUpdated = useCallback((updated: Book) => {
    setLibrary((prev) =>
      prev
        ? {
            ...prev,
            books: prev.books.map((b) => (b.id === updated.id ? updated : b)),
          }
        : prev
    );
  }, []);

  const handleNoteCreated = useCallback((note: BookNote) => {
    setLibrary((prev) =>
      prev
        ? {
            ...prev,
            notes: [note, ...(prev.notes ?? [])],
          }
        : prev
    );
  }, []);

  const handleNoteUpdated = useCallback((note: BookNote) => {
    setLibrary((prev) =>
      prev
        ? {
            ...prev,
            notes: (prev.notes ?? []).map((n) => (n.id === note.id ? note : n)),
          }
        : prev
    );
  }, []);

  const handleNoteDeleted = useCallback((noteId: string) => {
    setLibrary((prev) =>
      prev
        ? {
            ...prev,
            notes: (prev.notes ?? []).filter((n) => n.id !== noteId),
          }
        : prev
    );
  }, []);

  return {
    loading,
    loadError,
    fromOfflineCache,
    reload: () => loadAll(false),
    shelves,
    books,
    placements,
    notes,
    bookMap,
    shelfMap,
    placementByBookId,
    notesByBookId,
    unplacedCount,
    visibleShelves,
    filteredBooks,
    matchedSnippetsByBook,
    matchedBookIds,
    hasActiveFilters,
    privateFieldsHidden,
    writesLocked: authInfo.protectUserWrites && !authInfo.authenticated,
    authenticated: authInfo.authenticated,
    pxPerCm,
    setPxPerCm,
    searchQuery,
    setSearchQuery,
    statusFilter,
    setStatusFilter,
    shelfFilter,
    setShelfFilter,
    onlyHasNotes,
    setOnlyHasNotes,
    onlyLoaned,
    setOnlyLoaned,
    clearAllFilters,
    handleUnlocked,
    handleBookUpdated,
    handleNoteCreated,
    handleNoteUpdated,
    handleNoteDeleted,
  };
}
