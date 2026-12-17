import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  createAdminBook,
  deleteAdminBook,
  fetchAdminExportJson,
  fetchAuthStatus,
  fetchLibraryWithMeta,
  importAdminBackup,
  logoutAdmin,
  replaceAdminShelfPlacements,
  setAdminBookPlacement,
  updateAdminBook,
  updateAdminShelves,
  type AuthStatus,
} from '../api/client';
import type { BookDraft } from '../components/Sidebar';
import { MIN_PX_PER_CM } from '../engine/defaults';
import {
  EPS,
  computeSnappedPlacement,
  findRotationPlacement,
  getPlacedBookRects,
  getShelfBounds,
  getValidRestingHeights,
  getVisualDimensions,
  roundCm,
  settleShelfPlacements,
} from '../engine/physics';
import type {
  Book,
  BookNote,
  LibraryState,
  Placement,
  ReadingStatus,
  Shelf,
} from '../types';

export type WorkspaceLoadState = 'loading' | 'ready' | 'error';
export type StatusFilter = 'all' | ReadingStatus;

export interface MatchingNoteSnippet {
  id: string;
  type: BookNote['type'];
  page_number: string | null;
  snippet: string;
}

interface UndoCommand {
  label: string;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

const MAX_HISTORY = 60;

const EMPTY_LIBRARY_STATE: LibraryState = {
  version: 2,
  privateFieldsHidden: false,
  shelves: [],
  books: [],
  placements: [],
  notes: [],
};

function generateClientBookId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `book-${Date.now().toString(36)}-${rand}`;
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

export function computeAutoScale(
  shelves: Shelf[],
  containerWidth?: number,
  options?: { showMeasurements?: boolean; maxScale?: number; viewportWidth?: number }
): number {
  if (typeof window === 'undefined') return 14;
  if (shelves.length === 0) return 14;

  const vw = options?.viewportWidth ?? window.innerWidth;
  const showMeasurements = Boolean(options?.showMeasurements);
  const maxScale = options?.maxScale ?? 15;
  const isTwoCol = vw >= 960;
  const sidePadding = vw >= 768 ? 48 : 24;
  const innerWidth = containerWidth
    ? Math.max(240, containerWidth - sidePadding)
    : Math.max(240, Math.min(vw, 1160) - sidePadding);

  const cardBaseOverhead = vw >= 768 ? 58 : 46;
  const rulerOverhead = showMeasurements ? 88 : 0;
  const cardOverhead = cardBaseOverhead + rulerOverhead;

  const lShelves = shelves.filter((s) => s.type === 'l-shape');
  const rectShelves = shelves.filter((s) => s.type === 'rect');

  let bestScale = maxScale;

  if (isTwoCol && lShelves.length >= 2) {
    const colWidth = (innerWidth - 20) / 2;
    const widestL = Math.max(...lShelves.map((s) => getShelfBounds(s).totalWidth));
    const lFit = Math.floor((colWidth - cardOverhead) / widestL);
    bestScale = Math.min(bestScale, lFit);

    if (rectShelves.length > 0) {
      const widestRect = Math.max(...rectShelves.map((s) => getShelfBounds(s).totalWidth));
      const rectFit = Math.floor((innerWidth - cardOverhead) / widestRect);
      bestScale = Math.min(bestScale, rectFit);
    }
  } else {
    const widest = Math.max(...shelves.map((s) => getShelfBounds(s).totalWidth), 45);
    const singleFit = Math.floor((innerWidth - cardOverhead) / widest);
    bestScale = Math.min(bestScale, singleFit);
  }

  return Math.max(MIN_PX_PER_CM, Math.min(maxScale, bestScale));
}

interface UseLibraryWorkspaceOptions {
  showToast: (text: string, tone?: 'info' | 'warning' | 'error') => void;
  onSessionExpired?: () => void;
}

export function useLibraryWorkspace({
  showToast,
  onSessionExpired,
}: UseLibraryWorkspaceOptions) {
  const [loadState, setLoadState] = useState<WorkspaceLoadState>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [fromOfflineCache, setFromOfflineCache] = useState(false);
  const [state, setState] = useState<LibraryState>(EMPTY_LIBRARY_STATE);
  const [pxPerCm, setPxPerCm] = useState<number>(14);

  const [authInfo, setAuthInfo] = useState<AuthStatus>({
    authenticated: false,
    protectUserWrites: true,
    publicPrivateFields: false,
    adminPasswordConfigured: true,
  });

  // Search & Filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [shelfFilter, setShelfFilter] = useState<string>('all');
  const [onlyHasNotes, setOnlyHasNotes] = useState(false);
  const [onlyLoaned, setOnlyLoaned] = useState(false);

  // StrictMode-safe Undo/Redo stacks (side effects never inside setState updaters)
  const [undoStack, setUndoStack] = useState<UndoCommand[]>([]);
  const [redoStack, setRedoStack] = useState<UndoCommand[]>([]);
  const undoStackRef = useRef<UndoCommand[]>([]);
  const redoStackRef = useRef<UndoCommand[]>([]);

  const stateRef = useRef(state);
  stateRef.current = state;
  const committedStateRef = useRef<LibraryState>(EMPTY_LIBRARY_STATE);
  const pendingMutationsRef = useRef<number>(0);
  const queueGenRef = useRef<number>(0);
  const loadStateRef = useRef(loadState);
  loadStateRef.current = loadState;
  const mutationQueueRef = useRef<Promise<void>>(Promise.resolve());

  const clearHistory = useCallback(() => {
    undoStackRef.current = [];
    redoStackRef.current = [];
    setUndoStack([]);
    setRedoStack([]);
  }, []);

  const applyOptimisticState = useCallback((next: LibraryState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const commitAuthoritativeState = useCallback(
    (nextCommitted: LibraryState) => {
      committedStateRef.current = nextCommitted;
      if (pendingMutationsRef.current <= 1) {
        stateRef.current = nextCommitted;
        setState(nextCommitted);
      }
    },
    []
  );

  const loadAll = useCallback(
    async (options?: { updateScale?: boolean; resetHistory?: boolean }) => {
      queueGenRef.current += 1;
      pendingMutationsRef.current = 0;
      if (stateRef.current.shelves.length === 0) {
        setLoadState('loading');
      }
      setLoadError(null);
      try {
        const [{ library: lib, fromOfflineCache: offline }, auth] = await Promise.all([
          fetchLibraryWithMeta(),
          fetchAuthStatus().catch(() => null),
        ]);
        committedStateRef.current = lib;
        stateRef.current = lib;
        setState(lib);
        setFromOfflineCache(offline);
        if (options?.updateScale) {
          setPxPerCm(computeAutoScale(lib.shelves));
        }
        if (auth) {
          setAuthInfo(auth);
        }
        if (options?.resetHistory) {
          clearHistory();
        }
        setLoadState('ready');
      } catch (err) {
        setLoadState('error');
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Could not load library from server.'
        );
      }
    },
    [clearHistory]
  );

  useEffect(() => {
    void loadAll({ updateScale: true, resetHistory: true });
  }, [loadAll]);

  const handleUnauthorized = useCallback(() => {
    setAuthInfo((prev) => ({ ...prev, authenticated: false }));
    clearHistory();
    onSessionExpired?.();
    showToast('Your session expired. Please sign in again.', 'warning');
  }, [clearHistory, onSessionExpired, showToast]);

  const handleSignedIn = useCallback(async () => {
    await loadAll({ updateScale: false, resetHistory: true });
  }, [loadAll]);

  const handleSignOut = useCallback(async () => {
    try {
      await logoutAdmin();
    } catch {
      // ignore network errors on sign out
    }
    setAuthInfo((prev) => ({ ...prev, authenticated: false }));
    clearHistory();
    await loadAll({ updateScale: false, resetHistory: true });
    showToast('Signed out.');
  }, [clearHistory, loadAll, showToast]);

  const enqueueMutation = useCallback(
    (
      task: () => Promise<void>,
      options?: {
        optimisticState?: LibraryState;
        onRollback?: () => void;
      }
    ) => {
      if (loadStateRef.current !== 'ready') return;

      const gen = queueGenRef.current;
      pendingMutationsRef.current += 1;

      if (options?.optimisticState) {
        applyOptimisticState(options.optimisticState);
      }

      mutationQueueRef.current = mutationQueueRef.current.then(async () => {
        if (gen !== queueGenRef.current || loadStateRef.current !== 'ready') {
          pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
          return;
        }
        try {
          await task();
          pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
        } catch (err) {
          queueGenRef.current += 1;
          pendingMutationsRef.current = 0;

          const rollbackState = committedStateRef.current;
          stateRef.current = rollbackState;
          setState(rollbackState);
          options?.onRollback?.();

          if (err instanceof ApiError && err.status === 401) {
            handleUnauthorized();
            return;
          }
          showToast(
            err instanceof Error ? err.message : 'Failed to save change — reverted.',
            'error'
          );
        }
      });
    },
    [applyOptimisticState, handleUnauthorized, showToast]
  );

  const pushCommand = useCallback((cmd: UndoCommand) => {
    const nextUndo = [...undoStackRef.current, cmd].slice(-MAX_HISTORY);
    undoStackRef.current = nextUndo;
    redoStackRef.current = [];
    setUndoStack(nextUndo);
    setRedoStack([]);
  }, []);

  // ===== Reader Metadata Updates (Reading Status, Loans, Notes) =====

  const handleBookUpdated = useCallback((updated: Book) => {
    const nextBooks = stateRef.current.books.map((b) =>
      b.id === updated.id ? updated : b
    );
    const nextState: LibraryState = { ...stateRef.current, books: nextBooks };
    stateRef.current = nextState;
    committedStateRef.current = {
      ...committedStateRef.current,
      books: committedStateRef.current.books.map((b) =>
        b.id === updated.id ? updated : b
      ),
    };
    setState(nextState);
  }, []);

  const handleNoteCreated = useCallback((note: BookNote) => {
    const nextNotes = [note, ...(stateRef.current.notes ?? [])];
    const nextState: LibraryState = { ...stateRef.current, notes: nextNotes };
    stateRef.current = nextState;
    committedStateRef.current = {
      ...committedStateRef.current,
      notes: [note, ...(committedStateRef.current.notes ?? [])],
    };
    setState(nextState);
  }, []);

  const handleNoteUpdated = useCallback((note: BookNote) => {
    const updateList = (list: BookNote[] | undefined) =>
      (list ?? []).map((n) => (n.id === note.id ? note : n));
    const nextState: LibraryState = {
      ...stateRef.current,
      notes: updateList(stateRef.current.notes),
    };
    stateRef.current = nextState;
    committedStateRef.current = {
      ...committedStateRef.current,
      notes: updateList(committedStateRef.current.notes),
    };
    setState(nextState);
  }, []);

  const handleNoteDeleted = useCallback((noteId: string) => {
    const filterList = (list: BookNote[] | undefined) =>
      (list ?? []).filter((n) => n.id !== noteId);
    const nextState: LibraryState = {
      ...stateRef.current,
      notes: filterList(stateRef.current.notes),
    };
    stateRef.current = nextState;
    committedStateRef.current = {
      ...committedStateRef.current,
      notes: filterList(committedStateRef.current.notes),
    };
    setState(nextState);
  }, []);

  // ===== Owner Edit Mode Operations (Server-Authoritative Physics) =====

  const addBook = useCallback(
    (draft: BookDraft) => {
      if (loadStateRef.current !== 'ready') return;
      const current = stateRef.current;
      const clientId = generateClientBookId();
      const optimisticBook: Book = {
        id: clientId,
        title: draft.title.trim(),
        color: draft.color,
        height: draft.height,
        width: draft.width,
        depth: draft.depth,
        reading_status: 'unread',
      };
      const optimisticState: LibraryState = {
        ...current,
        books: [...current.books, optimisticBook],
      };

      enqueueMutation(
        async () => {
          const res = await createAdminBook({ ...draft, id: clientId });
          commitAuthoritativeState(res.library);

          const createdBook = res.book;
          pushCommand({
            label: `Add "${createdBook.title}"`,
            undo: async () => {
              const del = await deleteAdminBook(createdBook.id);
              commitAuthoritativeState(del.library);
            },
            redo: async () => {
              const recreated = await createAdminBook({ ...draft, id: createdBook.id });
              commitAuthoritativeState(recreated.library);
            },
          });
          showToast(`Added "${createdBook.title}" to inventory.`);
        },
        { optimisticState }
      );
    },
    [commitAuthoritativeState, enqueueMutation, pushCommand, showToast]
  );

  const duplicateBook = useCallback(
    (book: Book) => {
      addBook({
        title: `${book.title} (Copy)`,
        color: book.color,
        height: book.height,
        width: book.width,
        depth: book.depth,
      });
    },
    [addBook]
  );

  const updateBook = useCallback(
    (bookId: string, draft: BookDraft) => {
      if (loadStateRef.current !== 'ready') return;
      const current = stateRef.current;
      const prevBook = current.books.find((b) => b.id === bookId);
      if (!prevBook) return;

      const prevDraft: BookDraft = {
        title: prevBook.title,
        color: prevBook.color,
        height: prevBook.height,
        width: prevBook.width,
        depth: prevBook.depth,
      };
      const prevPlacement = current.placements.find((p) => p.bookId === bookId) ?? null;

      const nextBooks = current.books.map((b) =>
        b.id === bookId ? { ...b, ...draft } : b
      );
      let nextPlacements = current.placements;
      if (prevPlacement) {
        const shelf = current.shelves.find((s) => s.id === prevPlacement.shelfId);
        if (shelf) {
          const nextMap = new Map(nextBooks.map((b) => [b.id, b]));
          nextPlacements = settleShelfPlacements(shelf, current.placements, nextMap).placements;
        }
      }

      const optimisticState: LibraryState = {
        ...current,
        books: nextBooks,
        placements: nextPlacements,
      };

      enqueueMutation(
        async () => {
          const res = await updateAdminBook(bookId, draft);
          commitAuthoritativeState(res.library);

          const wasEvicted = res.evictedBookIds.includes(bookId);
          pushCommand({
            label: `Edit "${draft.title}"`,
            undo: async () => {
              const undone = await updateAdminBook(bookId, prevDraft);
              if (wasEvicted && prevPlacement) {
                const placed = await setAdminBookPlacement(bookId, prevPlacement);
                commitAuthoritativeState(placed.library);
              } else {
                commitAuthoritativeState(undone.library);
              }
            },
            redo: async () => {
              const redone = await updateAdminBook(bookId, draft);
              commitAuthoritativeState(redone.library);
            },
          });

          if (wasEvicted) {
            showToast(
              `"${draft.title}" was moved to inventory because its updated size no longer fits.`,
              'warning'
            );
          } else {
            showToast(`Updated "${draft.title}".`);
          }
        },
        { optimisticState }
      );
    },
    [commitAuthoritativeState, enqueueMutation, pushCommand, showToast]
  );

  const deleteBook = useCallback(
    (bookId: string, onCleared?: () => void) => {
      if (loadStateRef.current !== 'ready') return;
      const current = stateRef.current;
      const book = current.books.find((b) => b.id === bookId);
      if (!book) return;

      const prevPlacement = current.placements.find((p) => p.bookId === bookId) ?? null;
      let nextPlacements = current.placements.filter((p) => p.bookId !== bookId);
      if (prevPlacement) {
        const shelf = current.shelves.find((s) => s.id === prevPlacement.shelfId);
        if (shelf) {
          const map = new Map(current.books.map((b) => [b.id, b]));
          nextPlacements = settleShelfPlacements(shelf, nextPlacements, map).placements;
        }
      }

      const optimisticState: LibraryState = {
        ...current,
        books: current.books.filter((b) => b.id !== bookId),
        placements: nextPlacements,
        notes: (current.notes ?? []).filter((n) => n.book_id !== bookId),
      };
      onCleared?.();

      enqueueMutation(
        async () => {
          const res = await deleteAdminBook(bookId);
          commitAuthoritativeState(res.library);
          clearHistory();
          showToast(`Deleted "${book.title}".`);
        },
        { optimisticState }
      );
    },
    [clearHistory, commitAuthoritativeState, enqueueMutation, showToast]
  );

  const placeBook = useCallback(
    (
      bookId: string,
      newPlacement: Placement | null,
      originShelfId?: string,
      onDone?: () => void
    ) => {
      if (loadStateRef.current !== 'ready') return;
      const current = stateRef.current;
      const book = current.books.find((b) => b.id === bookId);
      if (!book) return;

      const prevPlacement = current.placements.find((p) => p.bookId === bookId) ?? null;
      const shelfIds = new Set<string>();
      if (prevPlacement) shelfIds.add(prevPlacement.shelfId);
      if (originShelfId) shelfIds.add(originShelfId);
      if (newPlacement) shelfIds.add(newPlacement.shelfId);

      // Optimistic preview only; server validates and settles authoritatively
      const without = current.placements.filter((p) => p.bookId !== bookId);
      let settledPlacements = newPlacement ? [...without, newPlacement] : without;
      const bookMap = new Map(current.books.map((b) => [b.id, b]));
      for (const sid of shelfIds) {
        const sh = current.shelves.find((s) => s.id === sid);
        if (!sh) continue;
        settledPlacements = settleShelfPlacements(sh, settledPlacements, bookMap).placements;
      }

      const optimisticState: LibraryState = {
        ...current,
        placements: settledPlacements,
      };
      onDone?.();

      enqueueMutation(
        async () => {
          const res = await setAdminBookPlacement(bookId, newPlacement);
          commitAuthoritativeState(res.library);

          pushCommand({
            label: newPlacement ? `Move "${book.title}"` : `Unplace "${book.title}"`,
            undo: async () => {
              const undone = await setAdminBookPlacement(bookId, prevPlacement);
              commitAuthoritativeState(undone.library);
            },
            redo: async () => {
              const redone = await setAdminBookPlacement(bookId, newPlacement);
              commitAuthoritativeState(redone.library);
            },
          });
        },
        { optimisticState }
      );
    },
    [commitAuthoritativeState, enqueueMutation, pushCommand]
  );

  const rotatePlacedBook = useCallback(
    (bookId: string) => {
      const current = stateRef.current;
      if (loadStateRef.current !== 'ready') return;
      const book = current.books.find((b) => b.id === bookId);
      const placement = current.placements.find((p) => p.bookId === bookId);
      if (!book || !placement) return;
      const shelf = current.shelves.find((s) => s.id === placement.shelfId);
      if (!shelf) return;

      const currentBookMap = new Map(current.books.map((b) => [b.id, b]));
      const others = getPlacedBookRects(
        shelf.id,
        current.placements,
        currentBookMap,
        book.id
      );
      const rotated = findRotationPlacement(shelf, book, placement, others);
      if (!rotated) {
        showToast(
          `"${book.title}" cannot fit ${
            placement.orientation === 'vertical' ? 'lying flat' : 'standing'
          } on ${shelf.name}.`,
          'warning'
        );
        return;
      }

      placeBook(bookId, rotated, shelf.id);
    },
    [placeBook, showToast]
  );

  const nudgePlacedBook = useCallback(
    (bookId: string, dxCm: number, dyCm = 0) => {
      const current = stateRef.current;
      if (loadStateRef.current !== 'ready') return;
      const book = current.books.find((b) => b.id === bookId);
      const placement = current.placements.find((p) => p.bookId === bookId);
      if (!book || !placement) return;
      const shelf = current.shelves.find((s) => s.id === placement.shelfId);
      if (!shelf) return;

      const currentBookMap = new Map(current.books.map((b) => [b.id, b]));
      const others = getPlacedBookRects(
        shelf.id,
        current.placements,
        currentBookMap,
        book.id
      );
      const { w, h } = getVisualDimensions(book, placement.orientation);
      const { totalWidth } = getShelfBounds(shelf);
      const maxX = Math.max(0, roundCm(totalWidth - w));

      let targetX = placement.x;
      let targetY = placement.y;
      let found = false;

      if (dyCm !== 0) {
        const validYs = getValidRestingHeights(shelf, placement.x, w, h, others);
        if (dyCm > 0) {
          const higher = validYs.find((y) => y > placement.y + EPS);
          if (higher !== undefined) {
            targetY = higher;
            found = true;
          }
        } else {
          const lower = [...validYs].reverse().find((y) => y < placement.y - EPS);
          if (lower !== undefined) {
            targetY = lower;
            found = true;
          }
        }
      } else if (dxCm !== 0) {
        const dir = dxCm > 0 ? 1 : -1;
        const stepSize = Math.abs(dxCm);
        for (let step = 1; step <= 40; step++) {
          const candidateX = roundCm(
            Math.max(0, Math.min(maxX, placement.x + dir * stepSize * step))
          );
          if (dir > 0 && candidateX <= placement.x + EPS) break;
          if (dir < 0 && candidateX >= placement.x - EPS) break;

          const snap = computeSnappedPlacement(
            shelf,
            w,
            h,
            candidateX,
            placement.y,
            others,
            { disableHorizontalSnap: true }
          );
          if (
            snap.valid &&
            (Math.abs(snap.x - placement.x) > EPS || Math.abs(snap.y - placement.y) > EPS)
          ) {
            targetX = snap.x;
            targetY = snap.y;
            found = true;
            break;
          }
          if (candidateX <= EPS || candidateX >= maxX - EPS) break;
        }
      }

      if (!found) return;

      placeBook(
        bookId,
        {
          bookId,
          shelfId: shelf.id,
          x: targetX,
          y: targetY,
          orientation: placement.orientation,
        },
        shelf.id
      );
    },
    [placeBook]
  );

  const returnAllToInventory = useCallback(
    (shelfId: string, onDone?: () => void) => {
      if (loadStateRef.current !== 'ready') return;
      const current = stateRef.current;
      const shelf = current.shelves.find((s) => s.id === shelfId);
      const prevShelfPlacements = current.placements.filter((p) => p.shelfId === shelfId);
      if (!shelf || prevShelfPlacements.length === 0) return;

      const optimisticState: LibraryState = {
        ...current,
        placements: current.placements.filter((p) => p.shelfId !== shelfId),
      };
      onDone?.();

      enqueueMutation(
        async () => {
          const res = await replaceAdminShelfPlacements(shelfId, []);
          commitAuthoritativeState(res.library);

          pushCommand({
            label: `Clear ${shelf.name}`,
            undo: async () => {
              const undone = await replaceAdminShelfPlacements(shelfId, prevShelfPlacements);
              commitAuthoritativeState(undone.library);
            },
            redo: async () => {
              const redone = await replaceAdminShelfPlacements(shelfId, []);
              commitAuthoritativeState(redone.library);
            },
          });

          showToast(
            `Returned ${prevShelfPlacements.length} ${
              prevShelfPlacements.length === 1 ? 'book' : 'books'
            } from ${shelf.name} to inventory.`
          );
        },
        { optimisticState }
      );
    },
    [commitAuthoritativeState, enqueueMutation, pushCommand, showToast]
  );

  const saveShelves = useCallback(
    (updatedShelves: Shelf[], onClosed?: () => void) => {
      if (loadStateRef.current !== 'ready') return;
      const current = stateRef.current;
      const prevShelves = current.shelves;
      const prevPlacements = current.placements;

      const remainingIds = new Set(updatedShelves.map((s) => s.id));
      const map = new Map(current.books.map((b) => [b.id, b]));
      let nextPlacements = current.placements.filter((p) => remainingIds.has(p.shelfId));
      for (const shelf of updatedShelves) {
        nextPlacements = settleShelfPlacements(shelf, nextPlacements, map).placements;
      }

      const optimisticState: LibraryState = {
        ...current,
        shelves: updatedShelves,
        placements: nextPlacements,
      };
      onClosed?.();

      enqueueMutation(
        async () => {
          const res = await updateAdminShelves(updatedShelves);
          commitAuthoritativeState(res.library);

          pushCommand({
            label: 'Edit Shelves',
            undo: async () => {
              const undone = await updateAdminShelves(prevShelves, prevPlacements);
              commitAuthoritativeState(undone.library);
            },
            redo: async () => {
              const redone = await updateAdminShelves(updatedShelves);
              commitAuthoritativeState(redone.library);
            },
          });

          const evictedCount = res.evictedBookIds.length;
          if (evictedCount > 0) {
            showToast(
              `Shelves saved. ${evictedCount} ${
                evictedCount === 1 ? 'book' : 'books'
              } returned to inventory.`,
              'warning'
            );
          } else {
            showToast('Shelves saved.');
          }
        },
        { optimisticState }
      );
    },
    [commitAuthoritativeState, enqueueMutation, pushCommand, showToast]
  );

  const undo = useCallback(() => {
    if (loadStateRef.current !== 'ready') return;
    if (undoStackRef.current.length === 0) return;

    enqueueMutation(async () => {
      const currentUndo = undoStackRef.current;
      if (currentUndo.length === 0) return;
      const cmd = currentUndo[currentUndo.length - 1];
      await cmd.undo();

      const nextUndo = currentUndo.slice(0, -1);
      const nextRedo = [cmd, ...redoStackRef.current].slice(0, MAX_HISTORY);
      undoStackRef.current = nextUndo;
      redoStackRef.current = nextRedo;
      setUndoStack(nextUndo);
      setRedoStack(nextRedo);
    });
  }, [enqueueMutation]);

  const redo = useCallback(() => {
    if (loadStateRef.current !== 'ready') return;
    if (redoStackRef.current.length === 0) return;

    enqueueMutation(async () => {
      const currentRedo = redoStackRef.current;
      if (currentRedo.length === 0) return;
      const cmd = currentRedo[0];
      await cmd.redo();

      const nextRedo = currentRedo.slice(1);
      const nextUndo = [...undoStackRef.current, cmd].slice(-MAX_HISTORY);
      redoStackRef.current = nextRedo;
      undoStackRef.current = nextUndo;
      setRedoStack(nextRedo);
      setUndoStack(nextUndo);
    });
  }, [enqueueMutation]);

  const exportBackup = useCallback(async () => {
    try {
      const { filename, content } = await fetchAdminExportJson();
      const blob = new Blob([content], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Exported library backup JSON.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        handleUnauthorized();
        return;
      }
      showToast('Failed to export backup.', 'error');
    }
  }, [handleUnauthorized, showToast]);

  const importBackup = useCallback(
    (rawParsed: unknown, onDone?: () => void) => {
      enqueueMutation(async () => {
        const res = await importAdminBackup(rawParsed);
        commitAuthoritativeState(res.library);
        clearHistory();
        onDone?.();
        showToast(
          `Restored ${res.booksCount} books, ${res.placementsCount} placements, and ${res.notesCount} notes.`
        );
      });
    },
    [clearHistory, commitAuthoritativeState, enqueueMutation, showToast]
  );

  // ===== Derived Lookups & Filtered Views =====

  const shelves = state.shelves;
  const books = state.books;
  const placements = state.placements;
  const notes = state.notes ?? [];
  const privateFieldsHidden = Boolean(state.privateFieldsHidden);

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

  return {
    loadState,
    loadError,
    fromOfflineCache,
    state,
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
    authenticated: authInfo.authenticated,
    adminPasswordConfigured: authInfo.adminPasswordConfigured,
    writesLocked: authInfo.protectUserWrites && !authInfo.authenticated,
    canUndo: undoStack.length > 0 && loadState === 'ready',
    canRedo: redoStack.length > 0 && loadState === 'ready',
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
    reload: () => loadAll({ updateScale: false, resetHistory: true }),
    handleSignedIn,
    handleSignOut,
    handleBookUpdated,
    handleNoteCreated,
    handleNoteUpdated,
    handleNoteDeleted,
    addBook,
    duplicateBook,
    updateBook,
    deleteBook,
    placeBook,
    rotatePlacedBook,
    nudgePlacedBook,
    returnAllToInventory,
    saveShelves,
    undo,
    redo,
    exportBackup,
    importBackup,
  };
}
