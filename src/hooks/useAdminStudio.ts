import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  createAdminBook,
  fetchAdminExportJson,
  fetchLibrary,
  importAdminBackup,
  purgeAdminBook,
  replaceAdminShelfPlacements,
  restoreAdminBook,
  setAdminBookPlacement,
  softDeleteAdminBook,
  updateAdminBook,
  updateAdminShelves,
} from '../api/client';
import type { BookDraft } from '../components/Sidebar';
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
  LibraryState,
  Placement,
  Shelf,
  ShelfPlacementsUpdate,
} from '../types';

export type AdminLoadState = 'loading' | 'ready' | 'error';
export type AdminSaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface ConflictNotice {
  message: string;
  currentRevision?: number;
}

interface UndoCommand {
  label: string;
  undo: (baseRevision: number) => Promise<void>;
  redo: (baseRevision: number) => Promise<void>;
}

const MAX_HISTORY = 60;

const EMPTY_LIBRARY_STATE: LibraryState = {
  version: 2,
  revision: 0,
  shelves: [],
  books: [],
  placements: [],
  notes: [],
};

function shelfSlice(placements: Placement[], shelfId: string): ShelfPlacementsUpdate {
  return {
    shelfId,
    placements: placements.filter((p) => p.shelfId === shelfId),
  };
}

function generateClientBookId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `book-${Date.now().toString(36)}-${rand}`;
}

interface UseAdminStudioOptions {
  authenticated: boolean;
  onUnauthorized: () => void;
  showToast: (text: string, tone?: 'info' | 'warning' | 'error') => void;
}

export function useAdminStudio({
  authenticated,
  onUnauthorized,
  showToast,
}: UseAdminStudioOptions) {
  const [loadState, setLoadState] = useState<AdminLoadState>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [state, setState] = useState<LibraryState>(EMPTY_LIBRARY_STATE);
  const [saveStatus, setSaveStatus] = useState<AdminSaveStatus>('idle');
  const [conflict, setConflict] = useState<ConflictNotice | null>(null);
  const [undoStack, setUndoStack] = useState<UndoCommand[]>([]);
  const [redoStack, setRedoStack] = useState<UndoCommand[]>([]);

  // Refs mirror stacks so undo/redo never put side effects inside setState updaters (StrictMode-safe)
  const undoStackRef = useRef<UndoCommand[]>([]);
  const redoStackRef = useRef<UndoCommand[]>([]);

  const stateRef = useRef(state);
  stateRef.current = state;

  // Authoritative last server-confirmed state for clean optimistic rollback
  const committedStateRef = useRef<LibraryState>(EMPTY_LIBRARY_STATE);
  const pendingMutationsRef = useRef<number>(0);
  const queueGenRef = useRef<number>(0);

  const revisionRef = useRef<number>(state.layoutRevision ?? state.revision ?? 0);
  revisionRef.current = state.layoutRevision ?? state.revision ?? 0;

  const loadStateRef = useRef(loadState);
  loadStateRef.current = loadState;

  const conflictRef = useRef(conflict);
  conflictRef.current = conflict;

  // Serialize all admin writes so rapid operations always chain with latest revision
  const mutationQueueRef = useRef<Promise<void>>(Promise.resolve());

  const applyOptimisticState = useCallback((next: LibraryState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const commitAuthoritativeState = useCallback(
    (updater: (committed: LibraryState) => LibraryState) => {
      const nextCommitted = updater(committedStateRef.current);
      committedStateRef.current = nextCommitted;
      revisionRef.current =
        nextCommitted.layoutRevision ?? nextCommitted.revision ?? revisionRef.current;

      if (pendingMutationsRef.current <= 1) {
        // No other optimistic mutations queued behind this one: sync UI to exact server state
        stateRef.current = nextCommitted;
        setState(nextCommitted);
      } else {
        // Newer optimistic mutations are already visible; only sync revision metadata
        setState((prev) => {
          const merged = {
            ...prev,
            revision: nextCommitted.revision,
            layoutRevision: nextCommitted.layoutRevision,
          };
          stateRef.current = merged;
          return merged;
        });
      }
    },
    []
  );

  const loadLibrary = useCallback(async () => {
    queueGenRef.current += 1;
    pendingMutationsRef.current = 0;
    setLoadState('loading');
    setLoadError(null);
    setConflict(null);
    try {
      const lib = await fetchLibrary();
      committedStateRef.current = lib;
      stateRef.current = lib;
      setState(lib);
      revisionRef.current = lib.layoutRevision ?? lib.revision ?? 1;
      undoStackRef.current = [];
      redoStackRef.current = [];
      setUndoStack([]);
      setRedoStack([]);
      setLoadState('ready');
      setSaveStatus('saved');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      // CRITICAL: Never substitute sample/default books on fetch error.
      setLoadState('error');
      setLoadError(
        err instanceof Error
          ? err.message
          : 'Could not load library from server. Editing is disabled until reloaded.'
      );
      setSaveStatus('error');
    }
  }, [onUnauthorized]);

  useEffect(() => {
    if (!authenticated) {
      queueGenRef.current += 1;
      pendingMutationsRef.current = 0;
      setLoadState('loading');
      setLoadError(null);
      setConflict(null);
      committedStateRef.current = EMPTY_LIBRARY_STATE;
      stateRef.current = EMPTY_LIBRARY_STATE;
      setState(EMPTY_LIBRARY_STATE);
      undoStackRef.current = [];
      redoStackRef.current = [];
      setUndoStack([]);
      setRedoStack([]);
      return;
    }
    void loadLibrary();
  }, [authenticated, loadLibrary]);

  const enqueueMutation = useCallback(
    (
      task: () => Promise<void>,
      options?: {
        optimisticState?: LibraryState;
        onRollback?: () => void;
      }
    ) => {
      if (loadStateRef.current !== 'ready' || conflictRef.current) return;

      const gen = queueGenRef.current;
      pendingMutationsRef.current += 1;

      if (options?.optimisticState) {
        applyOptimisticState(options.optimisticState);
      }

      mutationQueueRef.current = mutationQueueRef.current.then(async () => {
        if (
          gen !== queueGenRef.current ||
          loadStateRef.current !== 'ready' ||
          conflictRef.current
        ) {
          pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
          return;
        }
        setSaveStatus('saving');
        try {
          await task();
          pendingMutationsRef.current = Math.max(0, pendingMutationsRef.current - 1);
          if (pendingMutationsRef.current === 0) {
            setSaveStatus('saved');
          }
        } catch (err) {
          // Invalidate any queued optimistic mutations behind this failed one and roll back cleanly
          queueGenRef.current += 1;
          pendingMutationsRef.current = 0;

          const rollbackState = committedStateRef.current;
          stateRef.current = rollbackState;
          revisionRef.current = rollbackState.revision ?? revisionRef.current;
          setState(rollbackState);
          options?.onRollback?.();

          setSaveStatus('error');
          if (err instanceof ApiError && err.status === 401) {
            onUnauthorized();
            return;
          }
          if (err instanceof ApiError && err.status === 409) {
            setConflict({
              message:
                'The library was updated in another tab or device. Reload the latest version before making further changes.',
              currentRevision: err.currentRevision,
            });
            showToast('Library updated elsewhere — changes reverted. Click Reload Latest.', 'warning');
            return;
          }
          showToast(
            err instanceof Error ? err.message : 'Failed to save change — reverted.',
            'error'
          );
        }
      });
    },
    [applyOptimisticState, onUnauthorized, showToast]
  );

  const pushCommand = useCallback((cmd: UndoCommand) => {
    const nextUndo = [...undoStackRef.current, cmd].slice(-MAX_HISTORY);
    undoStackRef.current = nextUndo;
    redoStackRef.current = [];
    setUndoStack(nextUndo);
    setRedoStack([]);
  }, []);

  // ===== Granular Admin Operations (Optimistic with Rollback) =====

  const addBook = useCallback(
    (draft: BookDraft) => {
      if (loadStateRef.current !== 'ready' || conflictRef.current) return;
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
          const res = await createAdminBook({ ...draft, id: clientId }, revisionRef.current);
          commitAuthoritativeState((prev) => ({
            ...prev,
            revision: res.revision,
            books: [...prev.books.filter((b) => b.id !== res.book.id), res.book],
          }));

          const createdBook = res.book;
          pushCommand({
            label: `Add "${createdBook.title}"`,
            undo: async (rev) => {
              const del = await softDeleteAdminBook(createdBook.id, rev);
              commitAuthoritativeState((prev) => ({
                ...prev,
                revision: del.revision,
                books: prev.books.filter((b) => b.id !== createdBook.id),
                placements: del.placements,
              }));
            },
            redo: async (rev) => {
              const rest = await restoreAdminBook(createdBook.id, rev);
              commitAuthoritativeState((prev) => ({
                ...prev,
                revision: rest.revision,
                layoutRevision: rest.revision,
                books: [...prev.books.filter((b) => b.id !== rest.book.id), rest.book],
                placements: rest.placements,
                notes: [
                  ...(prev.notes ?? []).filter((n) => n.book_id !== rest.book.id),
                  ...rest.notes,
                ],
              }));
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
      if (loadStateRef.current !== 'ready' || conflictRef.current) return;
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

      const nextBooks = current.books.map((b) =>
        b.id === bookId ? { ...b, ...draft } : b
      );
      const placement = current.placements.find((p) => p.bookId === bookId);
      let nextPlacements = current.placements;
      let affectedShelves: ShelfPlacementsUpdate[] | undefined;
      let prevAffectedShelves: ShelfPlacementsUpdate[] | undefined;
      let evicted = false;

      if (placement) {
        const shelf = current.shelves.find((s) => s.id === placement.shelfId);
        if (shelf) {
          const nextMap = new Map(nextBooks.map((b) => [b.id, b]));
          const settled = settleShelfPlacements(shelf, current.placements, nextMap);
          evicted = settled.evictedBookIds.includes(bookId);
          nextPlacements = settled.placements;
          affectedShelves = [shelfSlice(settled.placements, shelf.id)];
          prevAffectedShelves = [shelfSlice(current.placements, shelf.id)];
        }
      }

      const optimisticState: LibraryState = {
        ...current,
        books: nextBooks,
        placements: nextPlacements,
      };

      enqueueMutation(
        async () => {
          const res = await updateAdminBook(
            bookId,
            draft,
            revisionRef.current,
            affectedShelves
          );
          commitAuthoritativeState((prev) => ({
            ...prev,
            revision: res.revision,
            books: prev.books.map((b) => (b.id === bookId ? res.book : b)),
            placements: res.placements,
          }));

          pushCommand({
            label: `Edit "${draft.title}"`,
            undo: async (rev) => {
              const undone = await updateAdminBook(
                bookId,
                prevDraft,
                rev,
                prevAffectedShelves
              );
              commitAuthoritativeState((prev) => ({
                ...prev,
                revision: undone.revision,
                books: prev.books.map((b) => (b.id === bookId ? undone.book : b)),
                placements: undone.placements,
              }));
            },
            redo: async (rev) => {
              const redone = await updateAdminBook(bookId, draft, rev, affectedShelves);
              commitAuthoritativeState((prev) => ({
                ...prev,
                revision: redone.revision,
                books: prev.books.map((b) => (b.id === bookId ? redone.book : b)),
                placements: redone.placements,
              }));
            },
          });

          if (evicted) {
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
      if (loadStateRef.current !== 'ready' || conflictRef.current) return;
      const current = stateRef.current;
      const book = current.books.find((b) => b.id === bookId);
      if (!book) return;

      const prevPlacement = current.placements.find((p) => p.bookId === bookId) ?? null;
      let nextAffected: ShelfPlacementsUpdate[] | undefined;
      let prevAffected: ShelfPlacementsUpdate[] | undefined;
      let nextPlacements = current.placements.filter((p) => p.bookId !== bookId);

      if (prevPlacement) {
        const shelf = current.shelves.find((s) => s.id === prevPlacement.shelfId);
        if (shelf) {
          prevAffected = [shelfSlice(current.placements, shelf.id)];
          const map = new Map(current.books.map((b) => [b.id, b]));
          const settled = settleShelfPlacements(shelf, nextPlacements, map);
          nextPlacements = settled.placements;
          nextAffected = [shelfSlice(settled.placements, shelf.id)];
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
          const res = await softDeleteAdminBook(bookId, revisionRef.current, nextAffected);
          commitAuthoritativeState((prev) => ({
            ...prev,
            revision: res.revision,
            books: prev.books.filter((b) => b.id !== bookId),
            placements: res.placements,
            notes: (prev.notes ?? []).filter((n) => n.book_id !== bookId),
          }));

          pushCommand({
            label: `Delete "${book.title}"`,
            undo: async (rev) => {
              const restored = await restoreAdminBook(bookId, rev, {
                placement: prevPlacement,
                affectedShelves: prevAffected,
              });
              commitAuthoritativeState((prev) => ({
                ...prev,
                revision: restored.revision,
                layoutRevision: restored.revision,
                books: [...prev.books.filter((b) => b.id !== restored.book.id), restored.book],
                placements: restored.placements,
                notes: [
                  ...(prev.notes ?? []).filter((n) => n.book_id !== restored.book.id),
                  ...restored.notes,
                ],
              }));
              showToast(
                `Restored "${restored.book.title}"${
                  restored.notes.length > 0
                    ? ` with ${restored.notes.length} ${restored.notes.length === 1 ? 'note' : 'notes'} intact`
                    : ''
                }.`
              );
            },
            redo: async (rev) => {
              const redel = await softDeleteAdminBook(bookId, rev, nextAffected);
              commitAuthoritativeState((prev) => ({
                ...prev,
                revision: redel.revision,
                books: prev.books.filter((b) => b.id !== bookId),
                placements: redel.placements,
                notes: (prev.notes ?? []).filter((n) => n.book_id !== bookId),
              }));
            },
          });

          showToast(`Deleted "${book.title}". Press Ctrl+Z to undo (notes preserved).`);
        },
        { optimisticState }
      );
    },
    [commitAuthoritativeState, enqueueMutation, pushCommand, showToast]
  );

  const placeBook = useCallback(
    (
      bookId: string,
      newPlacement: Placement | null,
      originShelfId?: string,
      onDone?: () => void
    ) => {
      if (loadStateRef.current !== 'ready' || conflictRef.current) return;
      const current = stateRef.current;
      const book = current.books.find((b) => b.id === bookId);
      if (!book) return;

      const prevPlacement = current.placements.find((p) => p.bookId === bookId) ?? null;
      const shelfIds = new Set<string>();
      if (prevPlacement) shelfIds.add(prevPlacement.shelfId);
      if (originShelfId) shelfIds.add(originShelfId);
      if (newPlacement) shelfIds.add(newPlacement.shelfId);

      const prevAffected: ShelfPlacementsUpdate[] = Array.from(shelfIds).map((sid) =>
        shelfSlice(current.placements, sid)
      );

      const without = current.placements.filter((p) => p.bookId !== bookId);
      let settledPlacements = newPlacement ? [...without, newPlacement] : without;
      const bookMap = new Map(current.books.map((b) => [b.id, b]));
      for (const sid of shelfIds) {
        const sh = current.shelves.find((s) => s.id === sid);
        if (!sh) continue;
        settledPlacements = settleShelfPlacements(sh, settledPlacements, bookMap).placements;
      }

      const nextAffected: ShelfPlacementsUpdate[] = Array.from(shelfIds).map((sid) =>
        shelfSlice(settledPlacements, sid)
      );

      const optimisticState: LibraryState = {
        ...current,
        placements: settledPlacements,
      };
      onDone?.();

      enqueueMutation(
        async () => {
          const res = await setAdminBookPlacement(bookId, revisionRef.current, {
            placement: newPlacement,
            affectedShelves: nextAffected,
          });
          commitAuthoritativeState((prev) => ({
            ...prev,
            revision: res.revision,
            placements: res.placements,
          }));

          pushCommand({
            label: newPlacement ? `Move "${book.title}"` : `Unplace "${book.title}"`,
            undo: async (rev) => {
              const undone = await setAdminBookPlacement(bookId, rev, {
                placement: prevPlacement,
                affectedShelves: prevAffected,
              });
              commitAuthoritativeState((prev) => ({
                ...prev,
                revision: undone.revision,
                placements: undone.placements,
              }));
            },
            redo: async (rev) => {
              const redone = await setAdminBookPlacement(bookId, rev, {
                placement: newPlacement,
                affectedShelves: nextAffected,
              });
              commitAuthoritativeState((prev) => ({
                ...prev,
                revision: redone.revision,
                placements: redone.placements,
              }));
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
      if (loadStateRef.current !== 'ready' || conflictRef.current) return;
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
      if (loadStateRef.current !== 'ready' || conflictRef.current) return;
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
        // Try desired increment first; if blocked by a book/step, scan forward in stepSize increments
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

      if (!found) {
        return;
      }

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
      if (loadStateRef.current !== 'ready' || conflictRef.current) return;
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
          const res = await replaceAdminShelfPlacements(shelfId, [], revisionRef.current);
          commitAuthoritativeState((prev) => ({
            ...prev,
            revision: res.revision,
            placements: res.placements,
          }));

          pushCommand({
            label: `Clear ${shelf.name}`,
            undo: async (rev) => {
              const undone = await replaceAdminShelfPlacements(
                shelfId,
                prevShelfPlacements,
                rev
              );
              commitAuthoritativeState((prev) => ({
                ...prev,
                revision: undone.revision,
                placements: undone.placements,
              }));
            },
            redo: async (rev) => {
              const redone = await replaceAdminShelfPlacements(shelfId, [], rev);
              commitAuthoritativeState((prev) => ({
                ...prev,
                revision: redone.revision,
                placements: redone.placements,
              }));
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
      if (loadStateRef.current !== 'ready' || conflictRef.current) return;
      const current = stateRef.current;
      const prevShelves = current.shelves;
      const prevPlacements = current.placements;

      const map = new Map(current.books.map((b) => [b.id, b]));
      let nextPlacements = [...current.placements];
      let totalEvicted = 0;
      for (const shelf of updatedShelves) {
        const settled = settleShelfPlacements(shelf, nextPlacements, map);
        nextPlacements = settled.placements;
        totalEvicted += settled.evictedBookIds.length;
      }

      const optimisticState: LibraryState = {
        ...current,
        shelves: updatedShelves,
        placements: nextPlacements,
      };
      onClosed?.();

      enqueueMutation(
        async () => {
          const res = await updateAdminShelves(
            updatedShelves,
            nextPlacements,
            revisionRef.current
          );
          commitAuthoritativeState((prev) => ({
            ...prev,
            revision: res.revision,
            shelves: res.shelves,
            placements: res.placements,
          }));

          pushCommand({
            label: 'Edit Shelves',
            undo: async (rev) => {
              const undone = await updateAdminShelves(prevShelves, prevPlacements, rev);
              commitAuthoritativeState((prev) => ({
                ...prev,
                revision: undone.revision,
                shelves: undone.shelves,
                placements: undone.placements,
              }));
            },
            redo: async (rev) => {
              const redone = await updateAdminShelves(updatedShelves, nextPlacements, rev);
              commitAuthoritativeState((prev) => ({
                ...prev,
                revision: redone.revision,
                shelves: redone.shelves,
                placements: redone.placements,
              }));
            },
          });

          if (totalEvicted > 0) {
            showToast(
              `Shelf dimensions saved. ${totalEvicted} ${
                totalEvicted === 1 ? 'book' : 'books'
              } returned to inventory to stay within new bounds.`,
              'warning'
            );
          } else {
            showToast('Shelf dimensions updated and saved.');
          }
        },
        { optimisticState }
      );
    },
    [commitAuthoritativeState, enqueueMutation, pushCommand, showToast]
  );

  const undo = useCallback(() => {
    if (loadStateRef.current !== 'ready' || conflictRef.current) return;
    if (undoStackRef.current.length === 0) return;

    enqueueMutation(async () => {
      const currentUndo = undoStackRef.current;
      if (currentUndo.length === 0) return;
      const cmd = currentUndo[currentUndo.length - 1];
      await cmd.undo(revisionRef.current);

      // Only pop/transfer once the server mutation succeeds
      const nextUndo = currentUndo.slice(0, -1);
      const nextRedo = [cmd, ...redoStackRef.current].slice(0, MAX_HISTORY);
      undoStackRef.current = nextUndo;
      redoStackRef.current = nextRedo;
      setUndoStack(nextUndo);
      setRedoStack(nextRedo);
    });
  }, [enqueueMutation]);

  const redo = useCallback(() => {
    if (loadStateRef.current !== 'ready' || conflictRef.current) return;
    if (redoStackRef.current.length === 0) return;

    enqueueMutation(async () => {
      const currentRedo = redoStackRef.current;
      if (currentRedo.length === 0) return;
      const cmd = currentRedo[0];
      await cmd.redo(revisionRef.current);

      // Only pop/transfer once the server mutation succeeds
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
      showToast('Exported full library backup JSON (including notes & statuses).');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      showToast('Failed to export backup.', 'error');
    }
  }, [onUnauthorized, showToast]);

  const importBackup = useCallback(
    (rawParsed: unknown, onDone?: () => void) => {
      enqueueMutation(async () => {
        const res = await importAdminBackup(rawParsed, revisionRef.current);
        commitAuthoritativeState(() => res.library);
        undoStackRef.current = [];
        redoStackRef.current = [];
        setUndoStack([]);
        setRedoStack([]);
        onDone?.();
        showToast(
          `Restored ${res.booksCount} books, ${res.placementsCount} placements, and ${res.notesCount} notes.`
        );
      });
    },
    [commitAuthoritativeState, enqueueMutation, showToast]
  );

  const restoreFromTrash = useCallback(
    (bookId: string, onRestored?: () => void) => {
      enqueueMutation(async () => {
        const restored = await restoreAdminBook(bookId, revisionRef.current);
        commitAuthoritativeState((prev) => ({
          ...prev,
          revision: restored.revision,
          layoutRevision: restored.revision,
          books: [...prev.books.filter((b) => b.id !== restored.book.id), restored.book],
          placements: restored.placements,
          notes: [
            ...(prev.notes ?? []).filter((n) => n.book_id !== restored.book.id),
            ...restored.notes,
          ],
        }));
        onRestored?.();
        showToast(
          `Restored "${restored.book.title}" to inventory${
            restored.notes.length > 0
              ? ` (${restored.notes.length} ${restored.notes.length === 1 ? 'note' : 'notes'} intact)`
              : ''
          }.`
        );
      });
    },
    [commitAuthoritativeState, enqueueMutation, showToast]
  );

  const purgeFromTrash = useCallback(
    (bookId: string, onPurged?: () => void) => {
      enqueueMutation(async () => {
        const res = await purgeAdminBook(bookId, revisionRef.current);
        commitAuthoritativeState((prev) => ({
          ...prev,
          revision: res.revision,
          layoutRevision: res.revision,
        }));
        onPurged?.();
        showToast('Permanently purged book and its notes from database.');
      });
    },
    [commitAuthoritativeState, enqueueMutation, showToast]
  );

  return {
    loadState,
    loadError,
    state,
    saveStatus,
    conflict,
    canUndo: undoStack.length > 0 && loadState === 'ready' && !conflict,
    canRedo: redoStack.length > 0 && loadState === 'ready' && !conflict,
    reload: loadLibrary,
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
    restoreFromTrash,
    purgeFromTrash,
  };
}
