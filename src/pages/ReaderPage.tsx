import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  Loader2,
  Maximize,
  Ruler,
  Shield,
  WifiOff,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { BookDetailDrawer } from '../components/BookDetailDrawer';
import { FitCheckModal } from '../components/FitCheckModal';
import { ReaderBookList } from '../components/ReaderBookList';
import { ReaderFilterBar, type ReaderView } from '../components/ReaderFilterBar';
import { ReadOnlyShelfCard } from '../components/ReadOnlyShelfCard';
import { MAX_PX_PER_CM, MIN_PX_PER_CM } from '../engine/defaults';
import { computeShelfStats, getPlacedBookRects } from '../engine/physics';
import { computeAutoMobileScale, useReaderLibrary } from '../hooks/useReaderLibrary';

interface ReaderPageProps {
  onNavigate: (path: string) => void;
}

export const ReaderPage: React.FC<ReaderPageProps> = ({ onNavigate }) => {
  const reader = useReaderLibrary();
  const [view, setView] = useState<ReaderView>('shelves');
  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [highlightedBookId, setHighlightedBookId] = useState<string | null>(null);
  const [showFitCheck, setShowFitCheck] = useState(false);

  const shelfCardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const bookButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const highlightTimerRef = useRef<number | null>(null);
  const pendingLocateRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const triggerScrollAndHighlight = useCallback(
    (bookId: string) => {
      const placement = reader.placementByBookId.get(bookId);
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

      setHighlightedBookId(bookId);
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedBookId((cur) => (cur === bookId ? null : cur));
      }, 2800);
    },
    [reader.placementByBookId]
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
      const placement = reader.placementByBookId.get(bookId);
      if (!placement) return;
      if (reader.shelfFilter !== 'all' && reader.shelfFilter !== placement.shelfId) {
        reader.setShelfFilter('all');
      }
      if (view !== 'shelves') {
        pendingLocateRef.current = bookId;
        setView('shelves');
      } else {
        triggerScrollAndHighlight(bookId);
      }
    },
    [reader, triggerScrollAndHighlight, view]
  );

  const selectedBook = selectedBookId ? reader.bookMap.get(selectedBookId) ?? null : null;
  const selectedPlacement = selectedBookId
    ? reader.placementByBookId.get(selectedBookId) ?? null
    : null;
  const selectedShelf = selectedPlacement
    ? reader.shelfMap.get(selectedPlacement.shelfId) ?? null
    : null;
  const selectedNotes = selectedBookId
    ? reader.notesByBookId.get(selectedBookId) ?? []
    : [];

  const readingCount = useMemo(
    () => reader.books.filter((b) => b.reading_status === 'reading').length,
    [reader.books]
  );
  const finishedCount = useMemo(
    () => reader.books.filter((b) => b.reading_status === 'finished').length,
    [reader.books]
  );
  const loanedCount = useMemo(
    () => reader.books.filter((b) => Boolean(b.loaned_to)).length,
    [reader.books]
  );

  const shelfRenderData = useMemo(() => {
    const map = new Map<
      string,
      {
        placedBooks: ReturnType<typeof getPlacedBookRects>;
        stats: ReturnType<typeof computeShelfStats>;
      }
    >();
    for (const shelf of reader.visibleShelves) {
      map.set(shelf.id, {
        placedBooks: getPlacedBookRects(shelf.id, reader.placements, reader.bookMap),
        stats: computeShelfStats(shelf, reader.placements, reader.bookMap),
      });
    }
    return map;
  }, [reader.visibleShelves, reader.placements, reader.bookMap]);

  return (
    <div className="reader-shell">
      <header className="reader-header">
        <div className="reader-header__inner">
          <div className="topbar__brand">
            <div className="brand-mark">
              <BookMarked size={18} />
            </div>
            <div>
              <h1 className="brand-title">ShelfScale</h1>
              <span className="brand-sub">
                {reader.books.length} books · {reader.shelves.length} shelves
              </span>
            </div>
          </div>

          <div className="reader-header__actions">
            <button
              type="button"
              className="btn btn--secondary btn--sm reader-fit-btn"
              onClick={() => setShowFitCheck(true)}
              title="Check if a book at the bookstore fits on your shelves"
            >
              <Ruler size={14} />
              <span>Fit Check</span>
            </button>

            <a
              href="/admin"
              className="icon-btn reader-admin-link"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/admin');
              }}
              title="Admin Studio"
              aria-label="Open Admin Studio"
            >
              <Shield size={16} />
            </a>
          </div>
        </div>
      </header>

      <main className="reader-main">
        {reader.loading ? (
          <div className="reader-loading">
            <Loader2 size={24} className="spin" />
            <span>Loading your library…</span>
          </div>
        ) : reader.loadError ? (
          <div className="reader-error-state">
            <p>{reader.loadError}</p>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => void reader.reload()}
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            {reader.fromOfflineCache && (
              <div className="reader-offline-banner" role="status">
                <WifiOff size={14} />
                <span>
                  Offline mode — showing cached shelves. Bookstore Fit Check works offline.
                </span>
              </div>
            )}

            <ReaderFilterBar
              view={view}
              onChangeView={setView}
              searchQuery={reader.searchQuery}
              onSearchChange={reader.setSearchQuery}
              statusFilter={reader.statusFilter}
              onStatusChange={reader.setStatusFilter}
              shelfFilter={reader.shelfFilter}
              onShelfChange={reader.setShelfFilter}
              onlyHasNotes={reader.onlyHasNotes}
              onToggleHasNotes={() => reader.setOnlyHasNotes((v) => !v)}
              onlyLoaned={reader.onlyLoaned}
              onToggleLoaned={() => reader.setOnlyLoaned((v) => !v)}
              hasActiveFilters={reader.hasActiveFilters}
              onClearAll={reader.clearAllFilters}
              shelves={reader.shelves}
              unplacedCount={reader.unplacedCount}
              filteredCount={reader.filteredBooks.length}
              readingCount={readingCount}
              finishedCount={finishedCount}
              loanedCount={loanedCount}
              privateFieldsHidden={reader.privateFieldsHidden}
              onUnlocked={reader.handleUnlocked}
            />

            {view === 'shelves' && (
              <section className="reader-shelves-section">
                <div className="reader-zoom-strip">
                  <span className="reader-zoom-hint">
                    Tap any spine to view details, reading status &amp; notes
                  </span>

                  <div className="topbar__group">
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={reader.pxPerCm <= MIN_PX_PER_CM}
                      onClick={() =>
                        reader.setPxPerCm((v) => Math.max(MIN_PX_PER_CM, v - 2))
                      }
                      aria-label="Zoom out"
                    >
                      <ZoomOut size={14} />
                    </button>
                    <span className="reader-scale-label mono">1cm={reader.pxPerCm}px</span>
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={reader.pxPerCm >= MAX_PX_PER_CM}
                      onClick={() =>
                        reader.setPxPerCm((v) => Math.min(MAX_PX_PER_CM, v + 2))
                      }
                      aria-label="Zoom in"
                    >
                      <ZoomIn size={14} />
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost btn--xs"
                      onClick={() =>
                        reader.setPxPerCm(computeAutoMobileScale(reader.shelves))
                      }
                      title="Fit shelves to screen width"
                    >
                      <Maximize size={12} />
                      <span>Fit</span>
                    </button>
                  </div>
                </div>

                <div className="reader-shelves-grid">
                  {reader.visibleShelves.map((shelf) => {
                    const data = shelfRenderData.get(shelf.id);
                    if (!data) return null;
                    return (
                      <ReadOnlyShelfCard
                        key={shelf.id}
                        shelf={shelf}
                        placedBooks={data.placedBooks}
                        stats={data.stats}
                        pxPerCm={reader.pxPerCm}
                        highlightedBookId={highlightedBookId}
                        activeBookId={selectedBookId}
                        matchedBookIds={reader.matchedBookIds}
                        onTapBook={setSelectedBookId}
                        cardRef={(el) => {
                          if (el) shelfCardRefs.current.set(shelf.id, el);
                          else shelfCardRefs.current.delete(shelf.id);
                        }}
                        bookRef={(bookId, el) => {
                          if (el) bookButtonRefs.current.set(bookId, el);
                          else bookButtonRefs.current.delete(bookId);
                        }}
                      />
                    );
                  })}
                </div>
              </section>
            )}

            {view === 'list' && (
              <ReaderBookList
                books={reader.filteredBooks}
                placementByBookId={reader.placementByBookId}
                shelfMap={reader.shelfMap}
                notesByBookId={reader.notesByBookId}
                matchedSnippetsByBook={reader.matchedSnippetsByBook}
                hasActiveFilters={reader.hasActiveFilters}
                onClearFilters={reader.clearAllFilters}
                onSelectBook={setSelectedBookId}
                onLocateBook={handleLocateOnShelf}
              />
            )}
          </>
        )}
      </main>

      <footer className="reader-footer">
        <span className="reader-footer__stats">
          {reader.books.length} books · {finishedCount} finished
          {!reader.privateFieldsHidden ? ` · ${reader.notes.length} notes` : ''}
        </span>
        <a
          href="/admin"
          className="reader-footer__admin"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('/admin');
          }}
        >
          <Shield size={12} />
          <span>Admin Studio</span>
        </a>
      </footer>

      {selectedBook && (
        <BookDetailDrawer
          book={selectedBook}
          placement={selectedPlacement}
          shelf={selectedShelf}
          notes={selectedNotes}
          writesLocked={reader.writesLocked}
          onUnlocked={reader.handleUnlocked}
          onBookUpdated={reader.handleBookUpdated}
          onNoteCreated={reader.handleNoteCreated}
          onNoteUpdated={reader.handleNoteUpdated}
          onNoteDeleted={reader.handleNoteDeleted}
          onLocateOnShelf={handleLocateOnShelf}
          onClose={() => setSelectedBookId(null)}
        />
      )}

      {showFitCheck && (
        <FitCheckModal
          shelves={reader.shelves}
          placements={reader.placements}
          bookMap={reader.bookMap}
          onClose={() => setShowFitCheck(false)}
        />
      )}
    </div>
  );
};
