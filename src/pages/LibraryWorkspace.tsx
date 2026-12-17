import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  PanelLeft,
  RefreshCw,
  RotateCw,
  Ruler,
  WifiOff,
} from 'lucide-react';
import { BookDetailDrawer } from '../components/BookDetailDrawer';
import { BookInspectBar } from '../components/BookInspectBar';
import { ConfirmDeleteModal } from '../components/ConfirmDeleteModal';
import { EditShelvesModal } from '../components/EditShelvesModal';
import { FitCheckModal } from '../components/FitCheckModal';
import { ReaderBookList } from '../components/ReaderBookList';
import { ReaderFilterBar, type WorkspaceView } from '../components/ReaderFilterBar';
import { ShelfCard } from '../components/ShelfCard';
import { Sidebar } from '../components/Sidebar';
import { SignInModal } from '../components/SignInModal';
import { WorkspaceHeader } from '../components/WorkspaceHeader';
import {
  MAX_PX_PER_CM,
  getContrastTextColor,
} from '../engine/defaults';
import {
  computeShelfStats,
  formatCm,
  getPlacedBookRects,
} from '../engine/physics';
import { getRenderedSpineColor } from '../engine/spineColor';
import { computeAutoScale, useLibraryWorkspace } from '../hooks/useLibraryWorkspace';
import { useShelfDrag } from '../hooks/useShelfDrag';
import type { Book, PlacedBookRect, Placement, ShelfStats } from '../types';

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'warning' | 'error';
}

const EMPTY_RECTS: PlacedBookRect[] = [];

export const LibraryWorkspace: React.FC = () => {
  const [view, setView] = useState<WorkspaceView>('shelves');
  const [editMode, setEditMode] = useState(false);
  const [browseMeasurements, setBrowseMeasurements] = useState(false);
  const [editMeasurements, setEditMeasurements] = useState(true);
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [detailBookId, setDetailBookId] = useState<string | null>(null);
  const [highlightedBookId, setHighlightedBookId] = useState<string | null>(null);
  const [editingBook, setEditingBook] = useState<Book | null>(null);
  const [pendingDeleteBook, setPendingDeleteBook] = useState<Book | null>(null);

  const [showSignIn, setShowSignIn] = useState(false);
  const [showEditShelves, setShowEditShelves] = useState(false);
  const [showFitCheck, setShowFitCheck] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const hasManualZoomRef = useRef(false);

  const shelfCardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const shelfCardRefCallbacks = useRef<Map<string, (el: HTMLElement | null) => void>>(
    new Map()
  );
  const bookButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const shelfInteriorRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const sidebarRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLElement>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const pendingLocateRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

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

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const handleSessionExpired = useCallback(() => {
    setEditMode(false);
    setEditingBook(null);
    setShowEditShelves(false);
    setPendingDeleteBook(null);
    setMobileSidebarOpen(false);
  }, []);

  const ws = useLibraryWorkspace({
    showToast,
    onSessionExpired: handleSessionExpired,
  });

  const activeEditMode = ws.authenticated && editMode;
  const activeShowMeasurements = activeEditMode ? editMeasurements : browseMeasurements;
  const actionsDisabled = ws.loadState !== 'ready';

  const {
    drag,
    startInventoryDrag,
    startShelfDrag,
    rotateActiveDrag,
    cancelDrag,
  } = useShelfDrag({
    enabled: activeEditMode && !actionsDisabled,
    state: ws.state,
    pxPerCm: ws.pxPerCm,
    shelfInteriorRefs,
    sidebarRef,
    canvasRef,
    onSelectBook: setSelectedBookId,
    onPlaceBook: ws.placeBook,
    showToast,
  });

  const placementByBookIdRef = useRef(ws.placementByBookId);
  placementByBookIdRef.current = ws.placementByBookId;

  const triggerScrollAndHighlight = useCallback(
    (bookId: string) => {
      const placement = placementByBookIdRef.current.get(bookId);
      if (!placement) return;

      const shelfEl = shelfCardRefs.current.get(placement.shelfId);
      if (shelfEl) {
        shelfEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }

      window.setTimeout(() => {
        const bookEl = bookButtonRefs.current.get(bookId);
        if (bookEl) {
          bookEl.scrollIntoView({
            behavior: 'smooth',
            block: 'nearest',
            inline: 'center',
          });
        }
      }, 220);

      setSelectedBookId(bookId);
      setHighlightedBookId(bookId);
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedBookId((cur) => (cur === bookId ? null : cur));
      }, 2800);
    },
    []
  );

  useEffect(() => {
    if (view === 'shelves' && pendingLocateRef.current) {
      const targetId = pendingLocateRef.current;
      pendingLocateRef.current = null;
      requestAnimationFrame(() => {
        triggerScrollAndHighlight(targetId);
      });
    }
  }, [view, triggerScrollAndHighlight]);

  const handleLocateOnShelf = useCallback(
    (bookId: string) => {
      const placement = ws.placementByBookId.get(bookId);
      if (!placement) return;
      if (ws.shelfFilter !== 'all' && ws.shelfFilter !== placement.shelfId) {
        ws.setShelfFilter('all');
      }
      if (view !== 'shelves') {
        pendingLocateRef.current = bookId;
        setView('shelves');
      } else {
        triggerScrollAndHighlight(bookId);
      }
    },
    [ws, triggerScrollAndHighlight, view]
  );

  const requestDeleteBook = useCallback(
    (bookId: string) => {
      const target = ws.bookMap.get(bookId);
      if (target) {
        setPendingDeleteBook(target);
      }
    },
    [ws.bookMap]
  );

  const confirmDeleteBook = useCallback(() => {
    if (!pendingDeleteBook) return;
    const id = pendingDeleteBook.id;
    setPendingDeleteBook(null);
    ws.deleteBook(id, () => {
      setSelectedBookId((prev) => (prev === id ? null : prev));
      setDetailBookId((prev) => (prev === id ? null : prev));
      setEditingBook((prev) => (prev?.id === id ? null : prev));
    });
  }, [pendingDeleteBook, ws]);

  // Edit-mode keyboard shortcuts (layout-independent event.code)
  const anyOverlayOpen =
    Boolean(detailBookId) ||
    showSignIn ||
    showEditShelves ||
    showFitCheck ||
    Boolean(pendingDeleteBook);

  useEffect(() => {
    if (!activeEditMode || actionsDisabled || anyOverlayOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.code === 'Escape' || e.key === 'Escape') {
        if (cancelDrag()) return;
        setSelectedBookId(null);
        return;
      }

      if (inEditable) return;

      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault();
        if (e.shiftKey) ws.redo();
        else ws.undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') {
        e.preventDefault();
        ws.redo();
        return;
      }

      if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (rotateActiveDrag()) {
          e.preventDefault();
          return;
        }
        if (selectedBookId) {
          e.preventDefault();
          ws.rotatePlacedBook(selectedBookId);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    actionsDisabled,
    activeEditMode,
    anyOverlayOpen,
    cancelDrag,
    rotateActiveDrag,
    selectedBookId,
    ws,
  ]);

  // Escape deselects inspect bar in browse mode when no overlay is open
  useEffect(() => {
    if (activeEditMode || anyOverlayOpen || !selectedBookId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedBookId(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeEditMode, anyOverlayOpen, selectedBookId]);

  const handleToggleEditMode = useCallback(() => {
    setEditMode((prev) => {
      const next = !prev;
      if (next) {
        setView('shelves');
      } else {
        setEditingBook(null);
        setMobileSidebarOpen(false);
      }
      return next;
    });
  }, []);

  const handleSignOut = useCallback(async () => {
    setEditMode(false);
    setEditingBook(null);
    setSelectedBookId(null);
    setDetailBookId(null);
    setPendingDeleteBook(null);
    setMobileSidebarOpen(false);
    await ws.handleSignOut();
  }, [ws]);

  const handleImportFile = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          ws.importBackup(parsed, () => {
            setSelectedBookId(null);
            setDetailBookId(null);
            setEditingBook(null);
          });
        } catch {
          showToast('Could not parse JSON backup file.', 'error');
        }
      };
      reader.readAsText(file);
    },
    [showToast, ws]
  );

  const handleZoomFit = useCallback(() => {
    hasManualZoomRef.current = false;
    const containerWidth = canvasRef.current?.clientWidth ?? window.innerWidth;
    const fitted = computeAutoScale(ws.shelves, containerWidth, {
      showMeasurements: activeShowMeasurements,
      maxScale: MAX_PX_PER_CM,
      viewportWidth: activeEditMode ? containerWidth : window.innerWidth,
    });
    ws.setPxPerCm(fitted);
  }, [activeEditMode, activeShowMeasurements, ws]);

  // Keep shared cm-to-px scale gracefully aligned on viewport resize unless user zoomed manually
  useEffect(() => {
    if (ws.loadState !== 'ready' || ws.shelves.length === 0) return;
    const handleResize = () => {
      if (hasManualZoomRef.current) return;
      const containerWidth = activeEditMode
        ? canvasRef.current?.clientWidth ?? window.innerWidth
        : undefined;
      const next = computeAutoScale(ws.shelves, containerWidth, {
        showMeasurements: false,
        viewportWidth: activeEditMode
          ? containerWidth ?? window.innerWidth
          : window.innerWidth,
      });
      ws.setPxPerCm((prev) => (prev === next ? prev : next));
    };
    window.addEventListener('resize', handleResize, { passive: true });
    return () => window.removeEventListener('resize', handleResize);
  }, [activeEditMode, ws]);

  const handleStartEditBook = useCallback((book: Book) => {
    setEditMode(true);
    setView('shelves');
    setEditingBook(book);
    setMobileSidebarOpen(true);
  }, []);

  const handleInventoryPointerDown = useCallback(
    (e: React.PointerEvent, book: Book) => {
      if (typeof window !== 'undefined' && window.innerWidth <= 960) {
        setMobileSidebarOpen(false);
      }
      startInventoryDrag(e, book);
    },
    [startInventoryDrag]
  );

  const {
    rotatePlacedBook,
    nudgePlacedBook,
    placeBook,
    returnAllToInventory,
  } = ws;

  const handleRegisterShelfInterior = useCallback(
    (shelfId: string, el: HTMLDivElement | null) => {
      if (el) shelfInteriorRefs.current.set(shelfId, el);
      else shelfInteriorRefs.current.delete(shelfId);
    },
    []
  );

  const getShelfCardRef = useCallback((shelfId: string) => {
    let cb = shelfCardRefCallbacks.current.get(shelfId);
    if (!cb) {
      cb = (el: HTMLElement | null) => {
        if (el) shelfCardRefs.current.set(shelfId, el);
        else shelfCardRefs.current.delete(shelfId);
      };
      shelfCardRefCallbacks.current.set(shelfId, cb);
    }
    return cb;
  }, []);

  const handleRegisterBookButton = useCallback(
    (bookId: string, el: HTMLButtonElement | null) => {
      if (el) bookButtonRefs.current.set(bookId, el);
      else bookButtonRefs.current.delete(bookId);
    },
    []
  );

  const handleOpenBookDetails = useCallback((bookId: string) => {
    setDetailBookId(bookId);
  }, []);

  const handleCloseDetailDrawer = useCallback(() => {
    setDetailBookId(null);
  }, []);

  const handleOpenSignIn = useCallback(() => {
    setShowSignIn(true);
  }, []);

  const handleBookDoubleClick = useCallback(
    (book: Book) => {
      rotatePlacedBook(book.id);
    },
    [rotatePlacedBook]
  );

  const handleBookKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, book: Book, placement: Placement) => {
      if (actionsDisabled) return;
      const stepCm = e.shiftKey ? 1.0 : 0.5;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        nudgePlacedBook(book.id, -stepCm, 0);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        nudgePlacedBook(book.id, stepCm, 0);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        nudgePlacedBook(book.id, 0, stepCm);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        nudgePlacedBook(book.id, 0, -stepCm);
      } else if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        rotatePlacedBook(book.id);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        placeBook(book.id, null, placement.shelfId, () => {
          setSelectedBookId(null);
          showToast(`Returned "${book.title}" to inventory.`);
        });
      } else if (e.key === 'Delete') {
        e.preventDefault();
        requestDeleteBook(book.id);
      }
    },
    [
      actionsDisabled,
      nudgePlacedBook,
      placeBook,
      requestDeleteBook,
      rotatePlacedBook,
      showToast,
    ]
  );

  const handleReturnAllToInventory = useCallback(
    (shelfId: string) => {
      returnAllToInventory(shelfId, () => {
        setSelectedBookId((prev) => {
          if (!prev) return null;
          const selP = placementByBookIdRef.current.get(prev);
          return selP?.shelfId === shelfId ? null : prev;
        });
      });
    },
    [returnAllToInventory]
  );

  const handleSaveShelves = useCallback(
    (updated: Parameters<typeof ws.saveShelves>[0]) => {
      ws.saveShelves(updated, () => setShowEditShelves(false));
    },
    [ws]
  );

  const readingCount = useMemo(
    () => ws.books.filter((b) => b.reading_status === 'reading').length,
    [ws.books]
  );
  const finishedCount = useMemo(
    () => ws.books.filter((b) => b.reading_status === 'finished').length,
    [ws.books]
  );
  const loanedCount = useMemo(
    () => ws.books.filter((b) => Boolean(b.loaned_to)).length,
    [ws.books]
  );

  const displayedShelves = activeEditMode ? ws.shelves : ws.visibleShelves;

  const placedBooksByShelf = useMemo(() => {
    const map = new Map<string, PlacedBookRect[]>();
    for (const shelf of displayedShelves) {
      const rects = getPlacedBookRects(shelf.id, ws.placements, ws.bookMap);
      map.set(shelf.id, rects.length > 0 ? rects : EMPTY_RECTS);
    }
    return map;
  }, [displayedShelves, ws.placements, ws.bookMap]);

  const statsByShelf = useMemo(() => {
    const map = new Map<string, ShelfStats>();
    for (const shelf of displayedShelves) {
      map.set(shelf.id, computeShelfStats(shelf, ws.placements, ws.bookMap));
    }
    return map;
  }, [displayedShelves, ws.placements, ws.bookMap]);

  const selectedShelfId = useMemo(
    () =>
      selectedBookId
        ? ws.placements.find((p) => p.bookId === selectedBookId)?.shelfId ?? null
        : null,
    [selectedBookId, ws.placements]
  );

  const highlightedShelfId = useMemo(
    () =>
      highlightedBookId
        ? ws.placements.find((p) => p.bookId === highlightedBookId)?.shelfId ?? null
        : null,
    [highlightedBookId, ws.placements]
  );

  const activeGhost = useMemo(() => {
    if (!drag?.isDragging || !drag.hoverShelfId || !drag.snap) return null;
    return {
      shelfId: drag.hoverShelfId,
      ghost: {
        ...drag.snap,
        book: drag.book,
        orientation: drag.orientation,
      },
    };
  }, [drag]);

  const selectedBook = selectedBookId ? ws.bookMap.get(selectedBookId) ?? null : null;
  const selectedPlacement = selectedBookId
    ? ws.placementByBookId.get(selectedBookId) ?? null
    : null;
  const selectedShelf = selectedPlacement
    ? ws.shelfMap.get(selectedPlacement.shelfId) ?? null
    : null;

  const detailBook = detailBookId ? ws.bookMap.get(detailBookId) ?? null : null;
  const detailPlacement = detailBookId
    ? ws.placementByBookId.get(detailBookId) ?? null
    : null;
  const detailShelf = detailPlacement
    ? ws.shelfMap.get(detailPlacement.shelfId) ?? null
    : null;
  const detailNotes = detailBookId ? ws.notesByBookId.get(detailBookId) ?? [] : [];

  const draggingBookId = drag?.isDragging ? drag.book.id : null;
  const draggingShelfId = drag?.isDragging ? drag.originShelfId ?? null : null;
  const isInventoryDropHover = Boolean(drag?.isDragging && drag.hoverInventory);

  return (
    <div
      className={`app-shell ${activeEditMode ? 'app-shell--edit' : 'app-shell--browse'} ${
        drag?.isDragging ? 'app-shell--dragging' : ''
      }`}
    >
      <WorkspaceHeader
        authenticated={ws.authenticated}
        editMode={activeEditMode}
        showZoom={
          ws.loadState === 'ready' &&
          (activeEditMode || (view === 'shelves' && browseMeasurements))
        }
        pxPerCm={ws.pxPerCm}
        setPxPerCm={ws.setPxPerCm}
        onManualZoom={() => {
          hasManualZoomRef.current = true;
        }}
        onZoomFit={handleZoomFit}
        canUndo={ws.canUndo}
        canRedo={ws.canRedo}
        onUndo={ws.undo}
        onRedo={ws.redo}
        actionsDisabled={actionsDisabled}
        onToggleEditMode={handleToggleEditMode}
        onOpenFitCheck={() => setShowFitCheck(true)}
        onOpenSignIn={() => setShowSignIn(true)}
        onEditShelves={() => setShowEditShelves(true)}
        onExport={ws.exportBackup}
        onImportFile={handleImportFile}
        onSignOut={handleSignOut}
      />

      {ws.loadState === 'loading' ? (
        <div className="admin-state-screen">
          <Loader2 size={24} className="spin" />
          <span>Loading your library…</span>
        </div>
      ) : ws.loadState === 'error' ? (
        <div className="admin-state-screen">
          <div className="admin-error-card" role="alert">
            <AlertTriangle size={24} />
            <h2>Could not load your library</h2>
            <p>{ws.loadError ?? 'The server did not return library data.'}</p>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void ws.reload()}
            >
              <RefreshCw size={14} />
              <span>Retry</span>
            </button>
          </div>
        </div>
      ) : activeEditMode ? (
        <div className="workspace">
          {mobileSidebarOpen && (
            <div
              className="sidebar-mobile-backdrop"
              onClick={() => setMobileSidebarOpen(false)}
              aria-hidden="true"
            />
          )}

          <Sidebar
            books={ws.books}
            placements={ws.placements}
            shelves={ws.shelves}
            editingBook={editingBook}
            selectedBookId={selectedBookId}
            isInventoryDropHover={isInventoryDropHover}
            isMobileOpen={mobileSidebarOpen}
            onCloseMobile={() => setMobileSidebarOpen(false)}
            sidebarRef={sidebarRef}
            onAddBook={ws.addBook}
            onUpdateBook={ws.updateBook}
            onCancelEdit={() => setEditingBook(null)}
            onStartEditBook={handleStartEditBook}
            onDuplicateBook={ws.duplicateBook}
            onDeleteBook={requestDeleteBook}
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
              <div className="canvas-hint-bar__left">
                <button
                  type="button"
                  className="btn btn--secondary btn--xs mobile-sidebar-toggle"
                  onClick={() => setMobileSidebarOpen(true)}
                  aria-expanded={mobileSidebarOpen}
                >
                  <PanelLeft size={13} />
                  <span>Catalog ({ws.unplacedCount} unplaced)</span>
                </button>
                <span>
                  Drag books onto any shelf · Tap a book to inspect, rotate, or edit
                </span>
              </div>

              <button
                type="button"
                className={`measurements-toggle ${editMeasurements ? 'active' : ''}`}
                aria-pressed={editMeasurements}
                onClick={() => setEditMeasurements((v) => !v)}
                title="Toggle centimeter rulers, gridlines, and clearance metrics"
              >
                <Ruler size={13} />
                <span>Measurements</span>
              </button>
            </div>

            <div className="shelves-grid">
              {displayedShelves.map((shelf) => {
                const stats = statsByShelf.get(shelf.id);
                if (!stats) return null;
                const placedBooks = placedBooksByShelf.get(shelf.id) ?? EMPTY_RECTS;
                const shelfGhost =
                  activeGhost && activeGhost.shelfId === shelf.id
                    ? activeGhost.ghost
                    : null;
                const isDropHover = Boolean(
                  drag?.isDragging && drag.hoverShelfId === shelf.id
                );
                const layoutSpan =
                  shelf.type === 'rect' || displayedShelves.length === 1
                    ? 'full'
                    : 'half';

                return (
                  <ShelfCard
                    key={shelf.id}
                    shelf={shelf}
                    placedBooks={placedBooks}
                    stats={stats}
                    pxPerCm={ws.pxPerCm}
                    editMode={true}
                    showMeasurements={editMeasurements}
                    layoutSpan={layoutSpan}
                    selectedBookId={selectedShelfId === shelf.id ? selectedBookId : null}
                    draggingBookId={draggingShelfId === shelf.id ? draggingBookId : null}
                    ghost={shelfGhost}
                    isDropHover={isDropHover}
                    onRegisterInterior={handleRegisterShelfInterior}
                    onBookPointerDown={startShelfDrag}
                    onBookDoubleClick={handleBookDoubleClick}
                    onBookKeyDown={handleBookKeyDown}
                    onSelectBook={setSelectedBookId}
                    onReturnAllToInventory={handleReturnAllToInventory}
                  />
                );
              })}
            </div>
          </main>
        </div>
      ) : (
        <main
          ref={canvasRef}
          className="reader-main"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedBookId(null);
          }}
        >
          {ws.fromOfflineCache && (
            <div className="reader-offline-banner" role="status">
              <WifiOff size={14} />
              <span>
                Offline mode — showing cached shelves. Fit Check works offline.
              </span>
            </div>
          )}

          <ReaderFilterBar
            view={view}
            onChangeView={(nextView) => {
              setView(nextView);
              if (nextView === 'list') setSelectedBookId(null);
            }}
            searchQuery={ws.searchQuery}
            onSearchChange={ws.setSearchQuery}
            statusFilter={ws.statusFilter}
            onStatusChange={ws.setStatusFilter}
            onlyHasNotes={ws.onlyHasNotes}
            onToggleHasNotes={() => ws.setOnlyHasNotes((v) => !v)}
            onlyLoaned={ws.onlyLoaned}
            onToggleLoaned={() => ws.setOnlyLoaned((v) => !v)}
            hasActiveFilters={ws.hasActiveFilters}
            onClearAll={ws.clearAllFilters}
            showMeasurements={browseMeasurements}
            onToggleMeasurements={() => setBrowseMeasurements((v) => !v)}
            filteredCount={ws.filteredBooks.length}
            readingCount={readingCount}
            finishedCount={finishedCount}
            loanedCount={loanedCount}
            privateFieldsHidden={ws.privateFieldsHidden}
          />

          {view === 'shelves' ? (
            <section className="reader-shelves-section">
              <div className="reader-shelves-grid">
                {displayedShelves.map((shelf) => {
                  const stats = statsByShelf.get(shelf.id);
                  if (!stats) return null;
                  const placedBooks = placedBooksByShelf.get(shelf.id) ?? EMPTY_RECTS;
                  const layoutSpan =
                    shelf.type === 'rect' || displayedShelves.length === 1
                      ? 'full'
                      : 'half';
                  return (
                    <ShelfCard
                      key={shelf.id}
                      shelf={shelf}
                      placedBooks={placedBooks}
                      stats={stats}
                      pxPerCm={ws.pxPerCm}
                      editMode={false}
                      showMeasurements={browseMeasurements}
                      layoutSpan={layoutSpan}
                      selectedBookId={selectedShelfId === shelf.id ? selectedBookId : null}
                      highlightedBookId={
                        highlightedShelfId === shelf.id ? highlightedBookId : null
                      }
                      matchedBookIds={ws.matchedBookIds}
                      onSelectBook={setSelectedBookId}
                      onOpenBookDetails={handleOpenBookDetails}
                      cardRef={getShelfCardRef(shelf.id)}
                      bookRef={handleRegisterBookButton}
                    />
                  );
                })}
              </div>
            </section>
          ) : (
            <ReaderBookList
              books={ws.filteredBooks}
              placementByBookId={ws.placementByBookId}
              shelfMap={ws.shelfMap}
              notesByBookId={ws.notesByBookId}
              matchedSnippetsByBook={ws.matchedSnippetsByBook}
              hasActiveFilters={ws.hasActiveFilters}
              onClearFilters={ws.clearAllFilters}
              onSelectBook={(id) => setDetailBookId(id)}
              onLocateBook={handleLocateOnShelf}
            />
          )}

          <footer className="reader-footer">
            <span className="reader-footer__stats">
              {ws.books.length} books · {finishedCount} finished
              {!ws.privateFieldsHidden ? ` · ${ws.notes.length} notes` : ''}
            </span>
          </footer>
        </main>
      )}

      {/* Lightweight, Non-Following Tap-to-Inspect Summary Bar */}
      {ws.loadState === 'ready' && selectedBook && !detailBookId && (
        <BookInspectBar
          book={selectedBook}
          placement={selectedPlacement}
          shelf={selectedShelf}
          editMode={activeEditMode}
          onOpenDetails={() => setDetailBookId(selectedBook.id)}
          onRotate={() => ws.rotatePlacedBook(selectedBook.id)}
          onEdit={() => handleStartEditBook(selectedBook)}
          onDuplicate={() => ws.duplicateBook(selectedBook)}
          onReturnToInventory={() => {
            if (selectedPlacement) {
              ws.placeBook(selectedBook.id, null, selectedPlacement.shelfId, () =>
                setSelectedBookId(null)
              );
            }
          }}
          onDelete={() => requestDeleteBook(selectedBook.id)}
          onClose={() => setSelectedBookId(null)}
        />
      )}

      {/* Drag Cursor Pill while actively dragging in Edit Mode */}
      {drag?.isDragging && (
        <div
          className="drag-cursor-pill"
          style={{
            transform: `translate3d(${drag.clientX + 16}px, ${drag.clientY + 16}px, 0)`,
          }}
        >
          <span
            className="drag-cursor-pill__swatch"
            style={{
              backgroundColor: getRenderedSpineColor(drag.book.color),
              color: getContrastTextColor(getRenderedSpineColor(drag.book.color)),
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

      {/* Tabbed Book Detail Drawer */}
      {detailBook && (
        <BookDetailDrawer
          key={detailBook.id}
          book={detailBook}
          placement={detailPlacement}
          shelf={detailShelf}
          notes={detailNotes}
          authenticated={ws.authenticated}
          writesLocked={ws.writesLocked}
          onOpenSignIn={handleOpenSignIn}
          onEditBook={ws.authenticated ? handleStartEditBook : undefined}
          onBookUpdated={ws.handleBookUpdated}
          onNoteCreated={ws.handleNoteCreated}
          onNoteUpdated={ws.handleNoteUpdated}
          onNoteDeleted={ws.handleNoteDeleted}
          onLocateOnShelf={handleLocateOnShelf}
          onClose={handleCloseDetailDrawer}
        />
      )}

      {showSignIn && (
        <SignInModal
          adminPasswordConfigured={ws.adminPasswordConfigured}
          onAuthenticated={ws.handleSignedIn}
          onClose={() => setShowSignIn(false)}
        />
      )}

      {showEditShelves && ws.loadState === 'ready' && (
        <EditShelvesModal
          shelves={ws.shelves}
          placements={ws.placements}
          onSave={handleSaveShelves}
          onClose={() => setShowEditShelves(false)}
        />
      )}

      {showFitCheck && (
        <FitCheckModal
          shelves={ws.shelves}
          placements={ws.placements}
          bookMap={ws.bookMap}
          onClose={() => setShowFitCheck(false)}
        />
      )}

      {pendingDeleteBook && (
        <ConfirmDeleteModal
          book={pendingDeleteBook}
          notesCount={(ws.notesByBookId.get(pendingDeleteBook.id) ?? []).length}
          onConfirm={confirmDeleteBook}
          onCancel={() => setPendingDeleteBook(null)}
        />
      )}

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
