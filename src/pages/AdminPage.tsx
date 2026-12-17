import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Loader2, PanelLeft, RefreshCw, RotateCw } from 'lucide-react';
import { fetchAuthStatus, logoutAdmin } from '../api/client';
import { AdminHeader } from '../components/AdminHeader';
import { AdminLogin } from '../components/AdminLogin';
import {
  BookTooltip,
  type BookTooltipHandle,
  type TooltipInfo,
} from '../components/BookTooltip';
import { EditShelvesModal } from '../components/EditShelvesModal';
import { SelectionBar } from '../components/SelectionBar';
import { ShelfCard } from '../components/ShelfCard';
import { Sidebar } from '../components/Sidebar';
import { TrashModal } from '../components/TrashModal';
import {
  DEFAULT_PX_PER_CM,
  MAX_PX_PER_CM,
  MIN_PX_PER_CM,
  getContrastTextColor,
} from '../engine/defaults';
import {
  computeShelfStats,
  formatCm,
  getPlacedBookRects,
  getShelfBounds,
} from '../engine/physics';
import { useAdminStudio } from '../hooks/useAdminStudio';
import { useShelfDrag } from '../hooks/useShelfDrag';
import type { Book, PlacedBookRect, Placement, ShelfStats } from '../types';

interface AdminPageProps {
  onNavigate: (path: string) => void;
}

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'warning' | 'error';
}

export const AdminPage: React.FC<AdminPageProps> = ({ onNavigate }) => {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [adminPasswordConfigured, setAdminPasswordConfigured] = useState(true);
  const [authBannerError, setAuthBannerError] = useState<string | null>(null);

  const [pxPerCm, setPxPerCm] = useState<number>(DEFAULT_PX_PER_CM);
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [editingBook, setEditingBook] = useState<Book | null>(null);
  const [showEditShelves, setShowEditShelves] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const shelfInteriorRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const sidebarRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLElement>(null);
  const tooltipRef = useRef<BookTooltipHandle>(null);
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

  const handleUnauthorized = useCallback(() => {
    setAuthenticated(false);
    setAuthBannerError('Your admin session expired. Please sign in again.');
  }, []);

  const studio = useAdminStudio({
    authenticated,
    onUnauthorized: handleUnauthorized,
    showToast,
  });

  const {
    addBook,
    updateBook,
    deleteBook,
    duplicateBook,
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
    reload,
  } = studio;

  const actionsDisabled = studio.loadState !== 'ready' || Boolean(studio.conflict);

  const handleClearTooltip = useCallback(() => {
    tooltipRef.current?.clear();
  }, []);

  const {
    drag,
    dragRef,
    startInventoryDrag,
    startShelfDrag,
    rotateActiveDrag,
    cancelDrag,
  } = useShelfDrag({
    enabled: authenticated && !actionsDisabled,
    state: studio.state,
    pxPerCm,
    shelfInteriorRefs,
    sidebarRef,
    canvasRef,
    onSelectBook: setSelectedBookId,
    onPlaceBook: placeBook,
    onClearTooltip: handleClearTooltip,
    showToast,
  });

  const handleHoverBookStart = useCallback(
    (info: TooltipInfo) => {
      if (dragRef.current?.isDragging) {
        tooltipRef.current?.clear();
      } else {
        tooltipRef.current?.show(info);
      }
    },
    [dragRef]
  );

  const handleHoverBookMove = useCallback(
    (clientX: number, clientY: number) => {
      if (dragRef.current?.isDragging) {
        tooltipRef.current?.clear();
      } else {
        tooltipRef.current?.move(clientX, clientY);
      }
    },
    [dragRef]
  );

  // Layout-independent keyboard shortcuts using event.code (works on Cyrillic/Latin layouts)
  useEffect(() => {
    if (!authenticated || actionsDisabled) return;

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
        if (showTrash) {
          setShowTrash(false);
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

      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') {
        e.preventDefault();
        redo();
        return;
      }

      if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (rotateActiveDrag()) {
          e.preventDefault();
          return;
        }
        if (selectedBookId) {
          e.preventDefault();
          rotatePlacedBook(selectedBookId);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    actionsDisabled,
    authenticated,
    cancelDrag,
    redo,
    rotateActiveDrag,
    rotatePlacedBook,
    selectedBookId,
    showEditShelves,
    showTrash,
    undo,
  ]);

  const handleLogout = useCallback(async () => {
    try {
      await logoutAdmin();
    } catch {
      // ignore
    }
    setAuthenticated(false);
    setSelectedBookId(null);
    setEditingBook(null);
    setAuthBannerError(null);
  }, []);

  const handleImportFile = useCallback(
    (file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          importBackup(parsed, () => {
            setSelectedBookId(null);
            setEditingBook(null);
          });
        } catch {
          showToast('Could not parse JSON backup file.', 'error');
        }
      };
      reader.readAsText(file);
    },
    [importBackup, showToast]
  );

  const handleZoomFit = useCallback(() => {
    const containerWidth = canvasRef.current?.clientWidth ?? 900;
    const widestCm = Math.max(
      ...studio.state.shelves.map((s) => getShelfBounds(s).totalWidth),
      45
    );
    const fitted = Math.floor((containerWidth - 150) / widestCm);
    const clamped = Math.max(MIN_PX_PER_CM, Math.min(MAX_PX_PER_CM, fitted));
    setPxPerCm(clamped);
  }, [studio.state.shelves]);

  const handleOpenEditShelves = useCallback(() => setShowEditShelves(true), []);
  const handleCloseEditShelves = useCallback(() => setShowEditShelves(false), []);
  const handleOpenTrash = useCallback(() => setShowTrash(true), []);
  const handleCloseTrash = useCallback(() => setShowTrash(false), []);
  const handleOpenMobileSidebar = useCallback(() => setMobileSidebarOpen(true), []);
  const handleCloseMobileSidebar = useCallback(() => setMobileSidebarOpen(false), []);
  const handleViewLibrary = useCallback(() => onNavigate('/'), [onNavigate]);
  const handleCancelEdit = useCallback(() => setEditingBook(null), []);
  const handleStartEditBook = useCallback((b: Book) => {
    setEditingBook(b);
    setMobileSidebarOpen(true);
  }, []);
  const handleClearSelection = useCallback(() => setSelectedBookId(null), []);

  const handleInventoryPointerDown = useCallback(
    (e: React.PointerEvent, book: Book) => {
      if (typeof window !== 'undefined' && window.innerWidth <= 960) {
        setMobileSidebarOpen(false);
      }
      startInventoryDrag(e, book);
    },
    [startInventoryDrag]
  );

  const handleRegisterShelfInterior = useCallback(
    (shelfId: string, el: HTMLDivElement | null) => {
      if (el) shelfInteriorRefs.current.set(shelfId, el);
      else shelfInteriorRefs.current.delete(shelfId);
    },
    []
  );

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
        deleteBook(book.id, () => {
          setSelectedBookId((prev) => (prev === book.id ? null : prev));
          setEditingBook((prev) => (prev?.id === book.id ? null : prev));
        });
      }
    },
    [actionsDisabled, deleteBook, nudgePlacedBook, placeBook, rotatePlacedBook, showToast]
  );

  const handleDeleteBook = useCallback(
    (bookId: string) => {
      deleteBook(bookId, () => {
        setSelectedBookId((prev) => (prev === bookId ? null : prev));
        setEditingBook((prev) => (prev?.id === bookId ? null : prev));
      });
    },
    [deleteBook]
  );

  const bookMap = useMemo(
    () => new Map(studio.state.books.map((b) => [b.id, b])),
    [studio.state.books]
  );
  const shelfMap = useMemo(
    () => new Map(studio.state.shelves.map((s) => [s.id, s])),
    [studio.state.shelves]
  );
  const placementByBookId = useMemo(
    () => new Map(studio.state.placements.map((p) => [p.bookId, p])),
    [studio.state.placements]
  );
  const placementByBookIdRef = useRef(placementByBookId);
  placementByBookIdRef.current = placementByBookId;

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

  const shelfRenderData = useMemo(() => {
    const map = new Map<string, { placedBooks: PlacedBookRect[]; stats: ShelfStats }>();
    for (const shelf of studio.state.shelves) {
      const placedBooks = getPlacedBookRects(
        shelf.id,
        studio.state.placements,
        bookMap
      );
      const stats = computeShelfStats(shelf, studio.state.placements, bookMap);
      map.set(shelf.id, { placedBooks, stats });
    }
    return map;
  }, [studio.state.shelves, studio.state.placements, bookMap]);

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

  const selectedBook = selectedBookId ? bookMap.get(selectedBookId) ?? null : null;
  const selectedPlacement = selectedBookId
    ? placementByBookId.get(selectedBookId) ?? null
    : null;
  const selectedShelf = selectedPlacement
    ? shelfMap.get(selectedPlacement.shelfId) ?? null
    : null;

  const handleRotateSelected = useCallback(() => {
    if (selectedBook) rotatePlacedBook(selectedBook.id);
  }, [rotatePlacedBook, selectedBook]);

  const handleEditSelected = useCallback(() => {
    if (selectedBook) {
      setEditingBook(selectedBook);
      setMobileSidebarOpen(true);
    }
  }, [selectedBook]);

  const handleDuplicateSelected = useCallback(() => {
    if (selectedBook) duplicateBook(selectedBook);
  }, [duplicateBook, selectedBook]);

  const handleUnplaceSelected = useCallback(() => {
    if (selectedBook && selectedPlacement) {
      placeBook(selectedBook.id, null, selectedPlacement.shelfId, () =>
        setSelectedBookId(null)
      );
    }
  }, [placeBook, selectedBook, selectedPlacement]);

  const handleDeleteSelected = useCallback(() => {
    if (selectedBook) {
      handleDeleteBook(selectedBook.id);
    }
  }, [handleDeleteBook, selectedBook]);

  const handleSaveShelves = useCallback(
    (updated: Parameters<typeof saveShelves>[0]) => {
      saveShelves(updated, handleCloseEditShelves);
    },
    [handleCloseEditShelves, saveShelves]
  );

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

  if (!authenticated) {
    return (
      <AdminLogin
        adminPasswordConfigured={adminPasswordConfigured}
        initialError={authBannerError}
        onAuthenticated={() => {
          setAuthBannerError(null);
          setAuthenticated(true);
        }}
        onBackToLibrary={handleViewLibrary}
      />
    );
  }

  const draggingBookId = drag?.isDragging ? drag.book.id : null;
  const isInventoryDropHover = Boolean(drag?.isDragging && drag.hoverInventory);

  return (
    <div className={`app-shell ${drag?.isDragging ? 'app-shell--dragging' : ''}`}>
      <AdminHeader
        pxPerCm={pxPerCm}
        setPxPerCm={setPxPerCm}
        onZoomFit={handleZoomFit}
        canUndo={studio.canUndo}
        canRedo={studio.canRedo}
        onUndo={undo}
        onRedo={redo}
        actionsDisabled={actionsDisabled}
        loadState={studio.loadState}
        saveStatus={studio.saveStatus}
        revision={studio.state.layoutRevision ?? studio.state.revision ?? 0}
        onEditShelves={handleOpenEditShelves}
        onOpenTrash={handleOpenTrash}
        onExport={exportBackup}
        onImportFile={handleImportFile}
        onViewLibrary={handleViewLibrary}
        onLogout={handleLogout}
      />

      {/* Conflict Banner (409 Stale Revision) */}
      {studio.conflict && (
        <div className="admin-alert-banner admin-alert-banner--warn" role="alert">
          <div className="admin-alert-banner__text">
            <AlertTriangle size={16} />
            <span>{studio.conflict.message}</span>
          </div>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => {
              setSelectedBookId(null);
              setEditingBook(null);
              void reload();
            }}
          >
            <RefreshCw size={13} />
            <span>Reload Latest</span>
          </button>
        </div>
      )}

      {/* Load Error / Loading States — editing completely blocked until ready */}
      {studio.loadState === 'loading' ? (
        <div className="admin-state-screen">
          <Loader2 size={26} className="spin" />
          <span>Loading library from SQLite…</span>
        </div>
      ) : studio.loadState === 'error' ? (
        <div className="admin-state-screen">
          <div className="admin-error-card" role="alert">
            <AlertTriangle size={24} />
            <h2>Could not load your library</h2>
            <p>{studio.loadError ?? 'The server did not return library data.'}</p>
            <p className="admin-error-card__hint">
              Editing and saving are disabled to protect your existing data from being overwritten.
            </p>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void reload()}
            >
              <RefreshCw size={14} />
              <span>Retry</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="workspace">
          {mobileSidebarOpen && (
            <div
              className="sidebar-mobile-backdrop"
              onClick={handleCloseMobileSidebar}
              aria-hidden="true"
            />
          )}

          <Sidebar
            books={studio.state.books}
            placements={studio.state.placements}
            shelves={studio.state.shelves}
            editingBook={editingBook}
            selectedBookId={selectedBookId}
            isInventoryDropHover={isInventoryDropHover}
            isMobileOpen={mobileSidebarOpen}
            onCloseMobile={handleCloseMobileSidebar}
            sidebarRef={sidebarRef}
            onAddBook={addBook}
            onUpdateBook={updateBook}
            onCancelEdit={handleCancelEdit}
            onStartEditBook={handleStartEditBook}
            onDuplicateBook={duplicateBook}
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
              <button
                type="button"
                className="btn btn--secondary btn--xs mobile-sidebar-toggle"
                onClick={handleOpenMobileSidebar}
                aria-expanded={mobileSidebarOpen}
              >
                <PanelLeft size={13} />
                <span>
                  Catalog ({studio.state.books.length - studio.state.placements.length}{' '}
                  unplaced)
                </span>
              </button>
              <span>
                Drag books onto any shelf · Arrows nudge · <kbd>R</kbd> rotate ·{' '}
                <kbd>Backspace</kbd> unplace · Hold <kbd>Alt</kbd> for free X
              </span>
            </div>

            <div className="shelves-grid">
              {studio.state.shelves.map((shelf) => {
                const renderData = shelfRenderData.get(shelf.id);
                if (!renderData) return null;
                const shelfGhost =
                  activeGhost && activeGhost.shelfId === shelf.id
                    ? activeGhost.ghost
                    : null;
                const isDropHover = Boolean(
                  drag?.isDragging && drag.hoverShelfId === shelf.id
                );

                return (
                  <ShelfCard
                    key={shelf.id}
                    shelf={shelf}
                    placedBooks={renderData.placedBooks}
                    stats={renderData.stats}
                    pxPerCm={pxPerCm}
                    selectedBookId={selectedBookId}
                    draggingBookId={draggingBookId}
                    ghost={shelfGhost}
                    isDropHover={isDropHover}
                    onRegisterInterior={handleRegisterShelfInterior}
                    onBookPointerDown={startShelfDrag}
                    onBookDoubleClick={handleBookDoubleClick}
                    onBookKeyDown={handleBookKeyDown}
                    onSelectBook={setSelectedBookId}
                    onReturnAllToInventory={handleReturnAllToInventory}
                    onHoverBookStart={handleHoverBookStart}
                    onHoverBookMove={handleHoverBookMove}
                    onHoverBookEnd={handleClearTooltip}
                  />
                );
              })}
            </div>
          </main>
        </div>
      )}

      {studio.loadState === 'ready' &&
        selectedBook &&
        selectedPlacement &&
        selectedShelf && (
          <SelectionBar
            book={selectedBook}
            placement={selectedPlacement}
            shelf={selectedShelf}
            onRotate={handleRotateSelected}
            onEdit={handleEditSelected}
            onDuplicate={handleDuplicateSelected}
            onReturnToInventory={handleUnplaceSelected}
            onDelete={handleDeleteSelected}
            onClose={handleClearSelection}
          />
        )}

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

      <BookTooltip ref={tooltipRef} />

      {showEditShelves && studio.loadState === 'ready' && (
        <EditShelvesModal
          shelves={studio.state.shelves}
          onSave={handleSaveShelves}
          onClose={handleCloseEditShelves}
        />
      )}

      {showTrash && studio.loadState === 'ready' && (
        <TrashModal
          onRestore={restoreFromTrash}
          onPurge={purgeFromTrash}
          onUnauthorized={handleUnauthorized}
          onClose={handleCloseTrash}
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
