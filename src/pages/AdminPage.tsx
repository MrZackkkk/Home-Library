import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookMarked,
  Check,
  Database,
  Download,
  ExternalLink,
  Loader2,
  Lock,
  LogOut,
  Maximize,
  Redo2,
  RotateCw,
  Shield,
  SlidersHorizontal,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ApiError,
  fetchAdminExportJson,
  fetchAuthStatus,
  fetchLibrary,
  importAdminBackup,
  loginAdmin,
  logoutAdmin,
  syncAdminLibraryState,
} from '../api/client';
import { BookTooltip, type TooltipInfo } from '../components/BookTooltip';
import { EditShelvesModal } from '../components/EditShelvesModal';
import { SelectionBar } from '../components/SelectionBar';
import { ShelfCard } from '../components/ShelfCard';
import { Sidebar, type BookDraft } from '../components/Sidebar';
import {
  DEFAULT_LIBRARY_STATE,
  DEFAULT_PX_PER_CM,
  MAX_PX_PER_CM,
  MIN_PX_PER_CM,
  generateId,
  getContrastTextColor,
} from '../engine/defaults';
import {
  computeShelfStats,
  computeSnappedPlacement,
  findRotationPlacement,
  formatCm,
  getPlacedBookRects,
  getShelfBounds,
  getVisualDimensions,
  settleShelfPlacements,
} from '../engine/physics';
import type {
  Book,
  LibraryState,
  Orientation,
  Placement,
  Shelf,
  SnapResult,
} from '../types';

interface AdminPageProps {
  onNavigate: (path: string) => void;
}

interface HistoryState {
  past: LibraryState[];
  present: LibraryState;
  future: LibraryState[];
}

interface DragSession {
  book: Book;
  source: 'inventory' | 'shelf';
  originShelfId?: string;
  originPlacement?: Placement;
  orientation: Orientation;
  startClientX: number;
  startClientY: number;
  clientX: number;
  clientY: number;
  grabOffsetXCm: number;
  grabOffsetYCm: number;
  isDragging: boolean;
  hoverShelfId: string | null;
  hoverInventory: boolean;
  snap: SnapResult | null;
  altPressed: boolean;
}

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'warning' | 'error';
}

const MAX_HISTORY = 80;
const DRAG_THRESHOLD_PX = 4;
const SHELF_HIT_MARGIN_PX = 24;

export const AdminPage: React.FC<AdminPageProps> = ({ onNavigate }) => {
  // Authentication gate state
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [adminPasswordConfigured, setAdminPasswordConfigured] = useState(true);
  const [passwordInput, setPasswordInput] = useState('');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  // Studio state
  const [history, setHistory] = useState<HistoryState>({
    past: [],
    present: DEFAULT_LIBRARY_STATE,
    future: [],
  });
  const [loaded, setLoaded] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [pxPerCm, setPxPerCm] = useState<number>(DEFAULT_PX_PER_CM);
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [editingBook, setEditingBook] = useState<Book | null>(null);
  const [showEditShelves, setShowEditShelves] = useState(false);
  const [tooltip, setTooltip] = useState<TooltipInfo | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [drag, setDrag] = useState<DragSession | null>(null);

  const shelfInteriorRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const sidebarRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const toastTimerRef = useRef<number | null>(null);

  const presentRef = useRef(history.present);
  presentRef.current = history.present;
  const pxPerCmRef = useRef(pxPerCm);
  pxPerCmRef.current = pxPerCm;
  const dragRef = useRef(drag);
  dragRef.current = drag;

  const showToast = useCallback(
    (text: string, tone: ToastMessage['tone'] = 'info') => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      setToast({ id: Date.now(), text, tone });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 3400);
    },
    []
  );

  // Check session on mount
  useEffect(() => {
    let active = true;
    fetchAuthStatus()
      .then((status) => {
        if (!active) return;
        setAuthenticated(status.authenticated);
        setAdminPasswordConfigured(status.adminPasswordConfigured);
        setAuthChecked(true);
      })
      .catch(() => {
        if (!active) return;
        setAuthenticated(false);
        setAuthChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Load library from SQLite once authenticated
  useEffect(() => {
    if (!authenticated) return;
    let active = true;
    setLoaded(false);
    fetchLibrary()
      .then((lib) => {
        if (!active) return;
        setHistory({ past: [], present: lib, future: [] });
        setLoaded(true);
        setSaveStatus('saved');
      })
      .catch((err) => {
        if (!active) return;
        setLoaded(true);
        setSaveStatus('error');
        showToast(
          err instanceof Error ? err.message : 'Could not load library from server.',
          'error'
        );
      });
    return () => {
      active = false;
    };
  }, [authenticated, showToast]);

  const handleUnauthorized = useCallback(() => {
    setAuthenticated(false);
    setLoginError('Your admin session expired. Please sign in again.');
  }, []);

  const persistAdminState = useCallback(
    (next: LibraryState) => {
      syncAdminLibraryState(next, setSaveStatus, handleUnauthorized);
    },
    [handleUnauthorized]
  );

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput) return;
    setLoggingIn(true);
    setLoginError(null);
    try {
      await loginAdmin(passwordInput);
      setPasswordInput('');
      setAuthenticated(true);
    } catch (err) {
      setLoginError(
        err instanceof ApiError ? err.message : 'Login failed. Please try again.'
      );
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logoutAdmin();
    } catch {
      // ignore
    }
    setAuthenticated(false);
    setSelectedBookId(null);
    setEditingBook(null);
  };

  const commitState = useCallback(
    (updater: (prev: LibraryState) => LibraryState) => {
      setHistory((curr) => {
        const next = updater(curr.present);
        if (next === curr.present) return curr;
        const past = [...curr.past, curr.present].slice(-MAX_HISTORY);
        persistAdminState(next);
        return {
          past,
          present: next,
          future: [],
        };
      });
    },
    [persistAdminState]
  );

  const handleUndo = useCallback(() => {
    setHistory((curr) => {
      if (curr.past.length === 0) return curr;
      const previous = curr.past[curr.past.length - 1];
      const nextPast = curr.past.slice(0, -1);
      persistAdminState(previous);
      return {
        past: nextPast,
        present: previous,
        future: [curr.present, ...curr.future].slice(0, MAX_HISTORY),
      };
    });
  }, [persistAdminState]);

  const handleRedo = useCallback(() => {
    setHistory((curr) => {
      if (curr.future.length === 0) return curr;
      const next = curr.future[0];
      const nextFuture = curr.future.slice(1);
      persistAdminState(next);
      return {
        past: [...curr.past, curr.present].slice(-MAX_HISTORY),
        present: next,
        future: nextFuture,
      };
    });
  }, [persistAdminState]);

  const state = history.present;

  const bookMap = useMemo(
    () => new Map(state.books.map((b) => [b.id, b])),
    [state.books]
  );

  const shelfMap = useMemo(
    () => new Map(state.shelves.map((s) => [s.id, s])),
    [state.shelves]
  );

  const placementByBookId = useMemo(
    () => new Map(state.placements.map((p) => [p.bookId, p])),
    [state.placements]
  );

  const evaluateDragAtPointer = useCallback(
    (
      session: DragSession,
      clientX: number,
      clientY: number,
      altPressed: boolean
    ): Pick<DragSession, 'hoverShelfId' | 'hoverInventory' | 'snap'> => {
      const current = presentRef.current;
      const scale = pxPerCmRef.current;
      const booksById = new Map(current.books.map((b) => [b.id, b]));

      let hoverInventory = false;
      if (session.source === 'shelf' && sidebarRef.current) {
        const sbRect = sidebarRef.current.getBoundingClientRect();
        if (
          clientX >= sbRect.left &&
          clientX <= sbRect.right &&
          clientY >= sbRect.top &&
          clientY <= sbRect.bottom
        ) {
          hoverInventory = true;
        }
      }

      if (hoverInventory) {
        return { hoverShelfId: null, hoverInventory: true, snap: null };
      }

      let matchedShelf: Shelf | null = null;
      let matchedRect: DOMRect | null = null;

      for (const shelf of current.shelves) {
        const el = shelfInteriorRefs.current.get(shelf.id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (
          clientX >= rect.left - SHELF_HIT_MARGIN_PX &&
          clientX <= rect.right + SHELF_HIT_MARGIN_PX &&
          clientY >= rect.top - SHELF_HIT_MARGIN_PX &&
          clientY <= rect.bottom + SHELF_HIT_MARGIN_PX
        ) {
          matchedShelf = shelf;
          matchedRect = rect;
          break;
        }
      }

      if (!matchedShelf || !matchedRect) {
        return { hoverShelfId: null, hoverInventory: false, snap: null };
      }

      const { w, h } = getVisualDimensions(session.book, session.orientation);
      const pointerXCm = (clientX - matchedRect.left) / scale;
      const pointerYCm = (matchedRect.bottom - clientY) / scale;

      const rawX = pointerXCm - session.grabOffsetXCm;
      const rawY = pointerYCm - session.grabOffsetYCm;

      const others = getPlacedBookRects(
        matchedShelf.id,
        current.placements,
        booksById,
        session.book.id
      );

      const snap = computeSnappedPlacement(matchedShelf, w, h, rawX, rawY, others, {
        disableHorizontalSnap: altPressed,
      });

      return {
        hoverShelfId: matchedShelf.id,
        hoverInventory: false,
        snap,
      };
    },
    []
  );

  const handleRotatePlacedBook = useCallback(
    (bookId: string) => {
      const current = presentRef.current;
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

      commitState((prev) => {
        const nextPlacements = prev.placements.map((p) =>
          p.bookId === book.id ? rotated : p
        );
        const map = new Map(prev.books.map((b) => [b.id, b]));
        const settled = settleShelfPlacements(shelf, nextPlacements, map);
        return {
          ...prev,
          placements: settled.placements,
        };
      });
    },
    [commitState, showToast]
  );

  // Global drag listeners
  useEffect(() => {
    if (!drag) return;

    const handlePointerMove = (e: PointerEvent) => {
      const active = dragRef.current;
      if (!active) return;

      const dx = e.clientX - active.startClientX;
      const dy = e.clientY - active.startClientY;
      const nowDragging =
        active.isDragging || Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX;

      if (!nowDragging) return;

      setTooltip(null);
      const evalRes = evaluateDragAtPointer(
        active,
        e.clientX,
        e.clientY,
        e.altKey
      );

      setDrag({
        ...active,
        isDragging: true,
        clientX: e.clientX,
        clientY: e.clientY,
        altPressed: e.altKey,
        ...evalRes,
      });
    };

    const handlePointerUp = () => {
      const active = dragRef.current;
      if (!active) return;

      if (!active.isDragging) {
        if (active.source === 'shelf') {
          setSelectedBookId(active.book.id);
        }
        setDrag(null);
        return;
      }

      if (active.hoverInventory && active.source === 'shelf') {
        const originShelf = active.originShelfId
          ? presentRef.current.shelves.find((s) => s.id === active.originShelfId)
          : null;
        commitState((prev) => {
          const without = prev.placements.filter(
            (p) => p.bookId !== active.book.id
          );
          if (!originShelf) return { ...prev, placements: without };
          const map = new Map(prev.books.map((b) => [b.id, b]));
          const settled = settleShelfPlacements(originShelf, without, map);
          return { ...prev, placements: settled.placements };
        });
        setSelectedBookId((id) => (id === active.book.id ? null : id));
        showToast(`Returned "${active.book.title}" to inventory.`);
      } else if (active.hoverShelfId && active.snap?.valid) {
        const targetShelfId = active.hoverShelfId;
        const { x, y } = active.snap;
        const newPlacement: Placement = {
          bookId: active.book.id,
          shelfId: targetShelfId,
          x,
          y,
          orientation: active.orientation,
        };

        commitState((prev) => {
          const without = prev.placements.filter(
            (p) => p.bookId !== active.book.id
          );
          let nextPlacements = [...without, newPlacement];
          const map = new Map(prev.books.map((b) => [b.id, b]));

          const shelvesToSettle = new Set<string>([targetShelfId]);
          if (active.originShelfId) shelvesToSettle.add(active.originShelfId);

          for (const sid of shelvesToSettle) {
            const sh = prev.shelves.find((s) => s.id === sid);
            if (!sh) continue;
            const res = settleShelfPlacements(sh, nextPlacements, map);
            nextPlacements = res.placements;
          }

          return {
            ...prev,
            placements: nextPlacements,
          };
        });
        setSelectedBookId(active.book.id);
      } else if (active.hoverShelfId && active.snap && !active.snap.valid) {
        showToast(
          active.snap.reason ?? 'Cannot place book in that position.',
          'warning'
        );
      }

      setDrag(null);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [Boolean(drag), commitState, evaluateDragAtPointer, showToast]);

  // Global keyboard shortcuts (Ctrl+Z, Ctrl+Y, R, Escape)
  useEffect(() => {
    if (!authenticated) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        if (dragRef.current) {
          setDrag(null);
          return;
        }
        if (showEditShelves) {
          setShowEditShelves(false);
          return;
        }
        setSelectedBookId(null);
        return;
      }

      if (inEditable) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (dragRef.current && dragRef.current.isDragging) {
          e.preventDefault();
          const active = dragRef.current;
          const nextOrientation: Orientation =
            active.orientation === 'vertical' ? 'horizontal' : 'vertical';
          const { w, h } = getVisualDimensions(active.book, nextOrientation);
          const rotatedSession: DragSession = {
            ...active,
            orientation: nextOrientation,
            grabOffsetXCm: w / 2,
            grabOffsetYCm: h / 2,
          };
          const evalRes = evaluateDragAtPointer(
            rotatedSession,
            active.clientX,
            active.clientY,
            active.altPressed
          );
          setDrag({
            ...rotatedSession,
            ...evalRes,
          });
          return;
        }

        if (selectedBookId) {
          e.preventDefault();
          handleRotatePlacedBook(selectedBookId);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    authenticated,
    evaluateDragAtPointer,
    handleRedo,
    handleRotatePlacedBook,
    handleUndo,
    selectedBookId,
    showEditShelves,
  ]);

  const handleInventoryPointerDown = useCallback(
    (e: React.PointerEvent, book: Book) => {
      if (e.button !== 0) return;
      e.preventDefault();
      setTooltip(null);
      const { w, h } = getVisualDimensions(book, 'vertical');
      setDrag({
        book,
        source: 'inventory',
        orientation: 'vertical',
        startClientX: e.clientX,
        startClientY: e.clientY,
        clientX: e.clientX,
        clientY: e.clientY,
        grabOffsetXCm: w / 2,
        grabOffsetYCm: h / 2,
        isDragging: false,
        hoverShelfId: null,
        hoverInventory: false,
        snap: null,
        altPressed: e.altKey,
      });
    },
    []
  );

  const handleBookPointerDown = useCallback(
    (e: React.PointerEvent, book: Book, placement: Placement) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();

      const interiorEl = shelfInteriorRefs.current.get(placement.shelfId);
      const scale = pxPerCmRef.current;
      const { w, h } = getVisualDimensions(book, placement.orientation);

      let grabOffsetXCm = w / 2;
      let grabOffsetYCm = h / 2;
      if (interiorEl) {
        const rect = interiorEl.getBoundingClientRect();
        const pointerXCm = (e.clientX - rect.left) / scale;
        const pointerYCm = (rect.bottom - e.clientY) / scale;
        grabOffsetXCm = Math.max(0, Math.min(w, pointerXCm - placement.x));
        grabOffsetYCm = Math.max(0, Math.min(h, pointerYCm - placement.y));
      }

      setDrag({
        book,
        source: 'shelf',
        originShelfId: placement.shelfId,
        originPlacement: placement,
        orientation: placement.orientation,
        startClientX: e.clientX,
        startClientY: e.clientY,
        clientX: e.clientX,
        clientY: e.clientY,
        grabOffsetXCm,
        grabOffsetYCm,
        isDragging: false,
        hoverShelfId: placement.shelfId,
        hoverInventory: false,
        snap: null,
        altPressed: e.altKey,
      });
    },
    []
  );

  // Book CRUD handlers
  const handleAddBook = useCallback(
    (draft: BookDraft) => {
      const newBook: Book = {
        id: generateId('book'),
        ...draft,
        reading_status: 'unread',
        started_at: null,
        finished_at: null,
        loaned_to: null,
        loaned_at: null,
      };
      commitState((prev) => ({
        ...prev,
        books: [...prev.books, newBook],
      }));
      showToast(`Added "${newBook.title}" to inventory.`);
    },
    [commitState, showToast]
  );

  const handleUpdateBook = useCallback(
    (bookId: string, draft: BookDraft) => {
      let evicted = false;
      commitState((prev) => {
        const nextBooks = prev.books.map((b) =>
          b.id === bookId ? { ...b, ...draft } : b
        );
        const placement = prev.placements.find((p) => p.bookId === bookId);
        if (!placement) {
          return { ...prev, books: nextBooks };
        }
        const shelf = prev.shelves.find((s) => s.id === placement.shelfId);
        if (!shelf) {
          return { ...prev, books: nextBooks };
        }
        const nextBookMap = new Map(nextBooks.map((b) => [b.id, b]));
        const res = settleShelfPlacements(shelf, prev.placements, nextBookMap);
        if (res.evictedBookIds.includes(bookId)) {
          evicted = true;
        }
        return {
          ...prev,
          books: nextBooks,
          placements: res.placements,
        };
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
    [commitState, showToast]
  );

  const handleDuplicateBook = useCallback(
    (book: Book) => {
      const copy: Book = {
        id: generateId('book'),
        title: `${book.title} (Copy)`,
        color: book.color,
        height: book.height,
        width: book.width,
        depth: book.depth,
        reading_status: 'unread',
        started_at: null,
        finished_at: null,
        loaned_to: null,
        loaned_at: null,
      };
      commitState((prev) => ({
        ...prev,
        books: [...prev.books, copy],
      }));
      showToast(`Duplicated "${book.title}" into inventory.`);
    },
    [commitState, showToast]
  );

  const handleDeleteBook = useCallback(
    (bookId: string) => {
      const book = bookMap.get(bookId);
      const placement = placementByBookId.get(bookId);
      commitState((prev) => {
        const nextBooks = prev.books.filter((b) => b.id !== bookId);
        let nextPlacements = prev.placements.filter((p) => p.bookId !== bookId);
        if (placement) {
          const shelf = prev.shelves.find((s) => s.id === placement.shelfId);
          if (shelf) {
            const map = new Map(nextBooks.map((b) => [b.id, b]));
            nextPlacements = settleShelfPlacements(
              shelf,
              nextPlacements,
              map
            ).placements;
          }
        }
        return {
          ...prev,
          books: nextBooks,
          placements: nextPlacements,
        };
      });
      if (selectedBookId === bookId) setSelectedBookId(null);
      if (editingBook?.id === bookId) setEditingBook(null);
      if (book) showToast(`Deleted "${book.title}".`);
    },
    [bookMap, commitState, editingBook?.id, placementByBookId, selectedBookId, showToast]
  );

  const handleUnplaceBook = useCallback(
    (bookId: string) => {
      const placement = placementByBookId.get(bookId);
      if (!placement) return;
      commitState((prev) => {
        const without = prev.placements.filter((p) => p.bookId !== bookId);
        const shelf = prev.shelves.find((s) => s.id === placement.shelfId);
        if (!shelf) return { ...prev, placements: without };
        const map = new Map(prev.books.map((b) => [b.id, b]));
        return {
          ...prev,
          placements: settleShelfPlacements(shelf, without, map).placements,
        };
      });
      setSelectedBookId(null);
    },
    [commitState, placementByBookId]
  );

  const handleReturnAllToInventory = useCallback(
    (shelfId: string) => {
      const shelf = shelfMap.get(shelfId);
      const count = state.placements.filter((p) => p.shelfId === shelfId).length;
      if (count === 0) return;

      commitState((prev) => ({
        ...prev,
        placements: prev.placements.filter((p) => p.shelfId !== shelfId),
      }));
      if (selectedBookId) {
        const selP = placementByBookId.get(selectedBookId);
        if (selP?.shelfId === shelfId) setSelectedBookId(null);
      }
      showToast(
        `Returned ${count} ${count === 1 ? 'book' : 'books'} from ${
          shelf?.name ?? 'shelf'
        } to inventory.`
      );
    },
    [commitState, placementByBookId, selectedBookId, shelfMap, showToast, state.placements]
  );

  const handleSaveShelves = useCallback(
    (updatedShelves: Shelf[]) => {
      let totalEvicted = 0;
      commitState((prev) => {
        const map = new Map(prev.books.map((b) => [b.id, b]));
        let nextPlacements = [...prev.placements];
        for (const shelf of updatedShelves) {
          const res = settleShelfPlacements(shelf, nextPlacements, map);
          nextPlacements = res.placements;
          totalEvicted += res.evictedBookIds.length;
        }
        return {
          ...prev,
          shelves: updatedShelves,
          placements: nextPlacements,
        };
      });
      setShowEditShelves(false);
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
    [commitState, showToast]
  );

  // Full DB Backup Export (includes notes, statuses, loans, placements, shelves)
  const handleExportJson = useCallback(async () => {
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
        handleUnauthorized();
        return;
      }
      showToast('Failed to export backup.', 'error');
    }
  }, [handleUnauthorized, showToast]);

  // Full DB Restore Import
  const handleImportFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;

      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          setSaveStatus('saving');
          const res = await importAdminBackup(parsed);
          setHistory({
            past: [],
            present: res.library,
            future: [],
          });
          setSaveStatus('saved');
          setSelectedBookId(null);
          setEditingBook(null);
          showToast(
            `Restored ${res.booksCount} books, ${res.placementsCount} placements, and ${res.notesCount} notes.`
          );
        } catch (err) {
          setSaveStatus('error');
          if (err instanceof ApiError && err.status === 401) {
            handleUnauthorized();
            return;
          }
          showToast(
            err instanceof Error
              ? err.message
              : 'Could not import JSON backup.',
            'error'
          );
        }
      };
      reader.readAsText(file);
    },
    [handleUnauthorized, showToast]
  );

  const handleZoomFit = useCallback(() => {
    const containerWidth = canvasRef.current?.clientWidth ?? 900;
    const widestCm = Math.max(
      ...state.shelves.map((s) => getShelfBounds(s).totalWidth),
      45
    );
    const fitted = Math.floor((containerWidth - 150) / widestCm);
    const clamped = Math.max(MIN_PX_PER_CM, Math.min(MAX_PX_PER_CM, fitted));
    setPxPerCm(clamped);
  }, [state.shelves]);

  // Auth checking splash
  if (!authChecked) {
    return (
      <div className="admin-auth-page">
        <div className="reader-loading">
          <Loader2 size={24} className="spin" />
          <span>Checking admin session…</span>
        </div>
      </div>
    );
  }

  // Protected Login Screen
  if (!authenticated) {
    return (
      <div className="admin-auth-page">
        <div className="admin-login-card">
          <div className="admin-login-card__brand">
            <div className="brand-mark brand-mark--lg">
              <Shield size={22} />
            </div>
            <div>
              <h1 className="admin-login-title">Admin Studio</h1>
              <p className="admin-login-sub">
                Sign in to edit books, arrange shelves, and manage backups.
              </p>
            </div>
          </div>

          {!adminPasswordConfigured && (
            <div className="drawer-error-banner">
              <strong>ADMIN_PASSWORD</strong> is not configured in the server environment. Set it in <code>.env</code> and restart the server.
            </div>
          )}

          <form onSubmit={handleLoginSubmit} className="admin-login-form">
            <label className="form-field">
              <span>Admin Password</span>
              <input
                type="password"
                placeholder="Enter admin password"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                autoComplete="current-password"
                autoFocus
                disabled={!adminPasswordConfigured || loggingIn}
              />
            </label>

            {loginError && <p className="form-error">{loginError}</p>}

            <button
              type="submit"
              className="btn btn--primary btn--full"
              disabled={!adminPasswordConfigured || loggingIn || !passwordInput}
            >
              {loggingIn ? (
                <>
                  <Loader2 size={14} className="spin" />
                  <span>Signing in…</span>
                </>
              ) : (
                <>
                  <Lock size={14} />
                  <span>Sign In to Admin Studio</span>
                </>
              )}
            </button>
          </form>

          <div className="admin-login-footer">
            <a
              href="/"
              className="btn btn--ghost btn--sm"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/');
              }}
            >
              <ArrowLeft size={14} />
              <span>Back to Library</span>
            </a>
          </div>
        </div>
      </div>
    );
  }

  const selectedBook = selectedBookId ? bookMap.get(selectedBookId) ?? null : null;
  const selectedPlacement = selectedBookId
    ? placementByBookId.get(selectedBookId) ?? null
    : null;
  const selectedShelf = selectedPlacement
    ? shelfMap.get(selectedPlacement.shelfId) ?? null
    : null;
  const zoomPercent = Math.round((pxPerCm / DEFAULT_PX_PER_CM) * 100);

  return (
    <div className={`app-shell ${drag?.isDragging ? 'app-shell--dragging' : ''}`}>
      {/* Top Admin Studio Header Bar */}
      <header className="topbar">
        <div className="topbar__brand">
          <div className="brand-mark">
            <BookMarked size={18} />
          </div>
          <div>
            <div className="brand-title-row">
              <h1 className="brand-title">ShelfScale 2D</h1>
              <span className="admin-badge">Admin</span>
            </div>
            <span className="brand-sub">Catalog &amp; Shelf Layout Studio</span>
          </div>
        </div>

        {/* Zoom / Real-World Scale Controls */}
        <div className="topbar__group topbar__zoom" title="Shared real-world scale across all shelves">
          <button
            type="button"
            className="icon-btn"
            disabled={pxPerCm <= MIN_PX_PER_CM}
            onClick={() => setPxPerCm((v) => Math.max(MIN_PX_PER_CM, v - 2))}
            title="Zoom out"
            aria-label="Zoom out"
          >
            <ZoomOut size={15} />
          </button>

          <button
            type="button"
            className="zoom-readout mono"
            onClick={() => setPxPerCm(DEFAULT_PX_PER_CM)}
            title="Click to reset to default 100% (1 cm = 16 px)"
          >
            <span>{zoomPercent}%</span>
            <span className="zoom-readout__scale">1cm = {pxPerCm}px</span>
          </button>

          <button
            type="button"
            className="icon-btn"
            disabled={pxPerCm >= MAX_PX_PER_CM}
            onClick={() => setPxPerCm((v) => Math.min(MAX_PX_PER_CM, v + 2))}
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn size={15} />
          </button>

          <button
            type="button"
            className="btn btn--ghost btn--xs"
            onClick={handleZoomFit}
            title="Fit widest shelf to viewport"
          >
            <Maximize size={12} />
            <span>Fit</span>
          </button>
        </div>

        {/* Actions */}
        <div className="topbar__actions">
          <div className="topbar__group">
            <button
              type="button"
              className="icon-btn"
              disabled={history.past.length === 0}
              onClick={handleUndo}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
            >
              <Undo2 size={15} />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={history.future.length === 0}
              onClick={handleRedo}
              title="Redo (Ctrl+Y)"
              aria-label="Redo"
            >
              <Redo2 size={15} />
            </button>
          </div>

          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => setShowEditShelves(true)}
          >
            <SlidersHorizontal size={14} />
            <span>Edit Shelves</span>
          </button>

          <div className="topbar__group">
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={handleExportJson}
              title="Download full database JSON backup (includes notes & statuses)"
            >
              <Download size={14} />
              <span>Export</span>
            </button>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => fileInputRef.current?.click()}
              title="Restore full database from JSON backup"
            >
              <Upload size={14} />
              <span>Import</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={handleImportFileChange}
            />
          </div>

          {/* SQLite Persistence Pill */}
          <div
            className={`save-pill save-pill--${saveStatus}`}
            title="Auto-persisted to SQLite database"
          >
            {saveStatus === 'saving' && (
              <>
                <Loader2 size={12} className="spin" />
                <span>Saving…</span>
              </>
            )}
            {saveStatus === 'saved' && (
              <>
                <Check size={12} />
                <span className="mono">SQLite</span>
              </>
            )}
            {saveStatus === 'error' && (
              <>
                <AlertCircle size={12} />
                <span>Save error</span>
              </>
            )}
            {saveStatus === 'idle' && (
              <>
                <Database size={12} />
                <span className="mono">{loaded ? 'Ready' : 'Loading…'}</span>
              </>
            )}
          </div>

          {/* View Library & Logout */}
          <a
            href="/"
            className="btn btn--secondary btn--sm"
            onClick={(e) => {
              e.preventDefault();
              onNavigate('/');
            }}
            title="Open mobile reader view (/)"
          >
            <ExternalLink size={13} />
            <span>View Library</span>
          </a>

          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={handleLogout}
            title="Sign out of Admin Studio"
          >
            <LogOut size={14} />
            <span>Logout</span>
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="workspace">
        <Sidebar
          books={state.books}
          placements={state.placements}
          shelves={state.shelves}
          editingBook={editingBook}
          selectedBookId={selectedBookId}
          isInventoryDropHover={Boolean(drag?.isDragging && drag.hoverInventory)}
          sidebarRef={sidebarRef}
          onAddBook={handleAddBook}
          onUpdateBook={handleUpdateBook}
          onCancelEdit={() => setEditingBook(null)}
          onStartEditBook={(b) => setEditingBook(b)}
          onDuplicateBook={handleDuplicateBook}
          onDeleteBook={handleDeleteBook}
          onSelectBook={setSelectedBookId}
          onInventoryPointerDown={handleInventoryPointerDown}
        />

        <main
          ref={canvasRef}
          className="canvas-area"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) setSelectedBookId(null);
          }}
        >
          <div className="canvas-hint-bar">
            <span>
              Drag books onto any shelf · Double-click or press <kbd>R</kbd> to rotate
              vertical/horizontal · Hold <kbd>Alt</kbd> for free horizontal positioning
            </span>
          </div>

          <div className="shelves-grid">
            {state.shelves.map((shelf) => {
              const placedBooks = getPlacedBookRects(
                shelf.id,
                state.placements,
                bookMap
              );
              const stats = computeShelfStats(shelf, state.placements, bookMap);
              const isGhostTarget = Boolean(
                drag?.isDragging && drag.hoverShelfId === shelf.id && drag.snap
              );

              return (
                <ShelfCard
                  key={shelf.id}
                  shelf={shelf}
                  placedBooks={placedBooks}
                  stats={stats}
                  pxPerCm={pxPerCm}
                  selectedBookId={selectedBookId}
                  draggingBookId={drag?.isDragging ? drag.book.id : null}
                  ghost={
                    isGhostTarget && drag?.snap
                      ? {
                          ...drag.snap,
                          book: drag.book,
                          orientation: drag.orientation,
                        }
                      : null
                  }
                  isDropHover={Boolean(
                    drag?.isDragging && drag.hoverShelfId === shelf.id
                  )}
                  interiorRef={(el) => {
                    if (el) {
                      shelfInteriorRefs.current.set(shelf.id, el);
                    } else {
                      shelfInteriorRefs.current.delete(shelf.id);
                    }
                  }}
                  onBookPointerDown={handleBookPointerDown}
                  onBookDoubleClick={(book) => handleRotatePlacedBook(book.id)}
                  onSelectBook={setSelectedBookId}
                  onReturnAllToInventory={handleReturnAllToInventory}
                  onHoverBook={(info) => {
                    if (dragRef.current?.isDragging) {
                      setTooltip(null);
                    } else {
                      setTooltip(info);
                    }
                  }}
                />
              );
            })}
          </div>
        </main>
      </div>

      {/* Selected Book Quick Inspector Bar */}
      {selectedBook && selectedPlacement && selectedShelf && (
        <SelectionBar
          book={selectedBook}
          placement={selectedPlacement}
          shelf={selectedShelf}
          onRotate={() => handleRotatePlacedBook(selectedBook.id)}
          onEdit={() => setEditingBook(selectedBook)}
          onDuplicate={() => handleDuplicateBook(selectedBook)}
          onReturnToInventory={() => handleUnplaceBook(selectedBook.id)}
          onDelete={() => handleDeleteBook(selectedBook.id)}
          onClose={() => setSelectedBookId(null)}
        />
      )}

      {/* Floating Drag Cursor Badge */}
      {drag?.isDragging && (
        <div
          className="drag-cursor-pill"
          style={{
            left: `${drag.clientX + 16}px`,
            top: `${drag.clientY + 16}px`,
          }}
        >
          <span
            className="drag-cursor-pill__swatch"
            style={{
              backgroundColor: drag.book.color,
              color: getContrastTextColor(drag.book.color),
            }}
          />
          <div className="drag-cursor-pill__text">
            <strong>{drag.book.title}</strong>
            <span className="mono">
              {drag.orientation === 'vertical'
                ? `${formatCm(drag.book.width)} × ${formatCm(drag.book.height)} cm (Standing)`
                : `${formatCm(drag.book.height)} × ${formatCm(drag.book.width)} cm (Flat)`}
            </span>
          </div>
          <span className="drag-cursor-pill__key">
            <RotateCw size={11} /> R
          </span>
        </div>
      )}

      {/* Hover Tooltip */}
      {!drag?.isDragging && <BookTooltip info={tooltip} />}

      {/* Edit Shelves Modal */}
      {showEditShelves && (
        <EditShelvesModal
          shelves={state.shelves}
          onSave={handleSaveShelves}
          onClose={() => setShowEditShelves(false)}
        />
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          key={toast.id}
          className={`toast toast--${toast.tone}`}
          role="status"
          aria-live="polite"
        >
          {toast.text}
        </div>
      )}
    </div>
  );
};
