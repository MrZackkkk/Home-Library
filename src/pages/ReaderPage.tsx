import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  Crosshair,
  HandHeart,
  LayoutGrid,
  List,
  Loader2,
  Maximize,
  MessageSquareText,
  Ruler,
  Search,
  Shield,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { fetchAuthStatus, fetchLibrary } from '../api/client';
import { BookDetailDrawer } from '../components/BookDetailDrawer';
import { FitCheckModal } from '../components/FitCheckModal';
import { ReadOnlyShelfCard } from '../components/ReadOnlyShelfCard';
import { MAX_PX_PER_CM, MIN_PX_PER_CM } from '../engine/defaults';
import {
  computeShelfStats,
  formatCm,
  getPlacedBookRects,
  getShelfBounds,
} from '../engine/physics';
import type {
  Book,
  BookNote,
  LibraryState,
  ReadingStatus,
  Shelf,
} from '../types';

interface ReaderPageProps {
  onNavigate: (path: string) => void;
}

type ReaderView = 'shelves' | 'list';
type StatusFilter = 'all' | ReadingStatus;

interface MatchingNoteSnippet {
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

function computeAutoMobileScale(shelves: Shelf[]): number {
  if (typeof window === 'undefined') return 12;
  const vw = window.innerWidth;
  if (vw >= 900) return 14;
  const widest = Math.max(...shelves.map((s) => getShelfBounds(s).totalWidth), 45);
  // Reserve padding + ruler + wood frame (~110px)
  const fitted = Math.floor((vw - 108) / widest);
  return Math.max(MIN_PX_PER_CM, Math.min(14, fitted));
}

export const ReaderPage: React.FC<ReaderPageProps> = ({ onNavigate }) => {
  const [library, setLibrary] = useState<LibraryState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [authInfo, setAuthInfo] = useState<{
    authenticated: boolean;
    protectUserWrites: boolean;
  }>({ authenticated: false, protectUserWrites: false });

  const [view, setView] = useState<ReaderView>('shelves');
  const [pxPerCm, setPxPerCm] = useState<number>(12);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [shelfFilter, setShelfFilter] = useState<string>('all');
  const [onlyHasNotes, setOnlyHasNotes] = useState(false);
  const [onlyLoaned, setOnlyLoaned] = useState(false);

  const [selectedBookId, setSelectedBookId] = useState<string | null>(null);
  const [highlightedBookId, setHighlightedBookId] = useState<string | null>(null);
  const [showFitCheck, setShowFitCheck] = useState(false);

  const shelfCardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const bookButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const highlightTimerRef = useRef<number | null>(null);
  const pendingLocateRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([fetchLibrary(), fetchAuthStatus().catch(() => null)])
      .then(([lib, auth]) => {
        if (!active) return;
        setLibrary(lib);
        setPxPerCm(computeAutoMobileScale(lib.shelves));
        if (auth) {
          setAuthInfo({
            authenticated: auth.authenticated,
            protectUserWrites: auth.protectUserWrites,
          });
        }
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load library');
        setLoading(false);
      });

    return () => {
      active = false;
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const shelves = library?.shelves ?? [];
  const books = library?.books ?? [];
  const placements = library?.placements ?? [];
  const notes = library?.notes ?? [];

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

  // Unified instant search (across titles + note/quote contents) & filters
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

  const triggerScrollAndHighlight = useCallback(
    (bookId: string) => {
      const placement = placementByBookId.get(bookId);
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
    [placementByBookId]
  );

  // If Locate was clicked while in List view, perform scroll+highlight right after Shelves mount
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
      const placement = placementByBookId.get(bookId);
      if (!placement) return;
      if (shelfFilter !== 'all' && shelfFilter !== placement.shelfId) {
        setShelfFilter('all');
      }
      if (view !== 'shelves') {
        pendingLocateRef.current = bookId;
        setView('shelves');
      } else {
        triggerScrollAndHighlight(bookId);
      }
    },
    [placementByBookId, shelfFilter, triggerScrollAndHighlight, view]
  );

  const handleZoomFit = useCallback(() => {
    setPxPerCm(computeAutoMobileScale(shelves));
  }, [shelves]);

  // Reader mutation state updates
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

  const clearAllFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setShelfFilter('all');
    setOnlyHasNotes(false);
    setOnlyLoaned(false);
  };

  const selectedBook = selectedBookId ? bookMap.get(selectedBookId) ?? null : null;
  const selectedPlacement = selectedBookId
    ? placementByBookId.get(selectedBookId) ?? null
    : null;
  const selectedShelf = selectedPlacement
    ? shelfMap.get(selectedPlacement.shelfId) ?? null
    : null;
  const selectedNotes = selectedBookId ? notesByBookId.get(selectedBookId) ?? [] : [];

  const writesLocked = authInfo.protectUserWrites && !authInfo.authenticated;

  const readingCount = books.filter((b) => b.reading_status === 'reading').length;
  const finishedCount = books.filter((b) => b.reading_status === 'finished').length;
  const loanedCount = books.filter((b) => Boolean(b.loaned_to)).length;

  return (
    <div className="reader-shell">
      {/* Mobile-First Sticky Header */}
      <header className="reader-header">
        <div className="reader-header__inner">
          <div className="topbar__brand">
            <div className="brand-mark">
              <BookMarked size={18} />
            </div>
            <div>
              <h1 className="brand-title">ShelfScale</h1>
              <span className="brand-sub">
                {books.length} books · {shelves.length} shelves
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

      {/* Main Scrollable Reader Content */}
      <main className="reader-main">
        {loading ? (
          <div className="reader-loading">
            <Loader2 size={24} className="spin" />
            <span>Loading your library…</span>
          </div>
        ) : loadError ? (
          <div className="reader-error-state">
            <p>{loadError}</p>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => window.location.reload()}
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            {/* Search & Filters Panel */}
            <section className="reader-controls" aria-label="Search and filter books">
              <div className="reader-search-row">
                <div className="reader-search-box">
                  <Search size={15} className="reader-search-box__icon" />
                  <input
                    type="search"
                    placeholder="Search titles, quotes, or notes…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    aria-label="Search book titles and notes"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                {/* Segmented View Toggle */}
                <div className="reader-view-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === 'shelves'}
                    className={`reader-view-tab ${view === 'shelves' ? 'active' : ''}`}
                    onClick={() => setView('shelves')}
                  >
                    <LayoutGrid size={14} />
                    <span>Shelves</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === 'list'}
                    className={`reader-view-tab ${view === 'list' ? 'active' : ''}`}
                    onClick={() => setView('list')}
                  >
                    <List size={14} />
                    <span>Books</span>
                    <span className="tab-count mono">{filteredBooks.length}</span>
                  </button>
                </div>
              </div>

              {/* Filter Chips Row 1: Reading Status & Special Filters */}
              <div className="filter-chips-scroll">
                {(
                  [
                    { value: 'all', label: 'All' },
                    { value: 'reading', label: `Reading${readingCount ? ` (${readingCount})` : ''}` },
                    { value: 'finished', label: `Finished${finishedCount ? ` (${finishedCount})` : ''}` },
                    { value: 'unread', label: 'Unread' },
                  ] as { value: StatusFilter; label: string }[]
                ).map((chip) => (
                  <button
                    key={chip.value}
                    type="button"
                    className={`filter-chip ${statusFilter === chip.value ? 'active' : ''}`}
                    onClick={() => setStatusFilter(chip.value)}
                  >
                    {chip.label}
                  </button>
                ))}

                <span className="filter-chip-divider" aria-hidden="true" />

                <button
                  type="button"
                  className={`filter-chip ${onlyHasNotes ? 'active filter-chip--accent' : ''}`}
                  onClick={() => setOnlyHasNotes((v) => !v)}
                >
                  <MessageSquareText size={12} />
                  <span>Has Notes</span>
                </button>

                <button
                  type="button"
                  className={`filter-chip ${onlyLoaned ? 'active filter-chip--warn' : ''}`}
                  onClick={() => setOnlyLoaned((v) => !v)}
                >
                  <HandHeart size={12} />
                  <span>Loaned Out{loanedCount ? ` (${loanedCount})` : ''}</span>
                </button>
              </div>

              {/* Filter Chips Row 2: Shelves */}
              <div className="filter-chips-scroll">
                <button
                  type="button"
                  className={`filter-chip filter-chip--subtle ${
                    shelfFilter === 'all' ? 'active' : ''
                  }`}
                  onClick={() => setShelfFilter('all')}
                >
                  All Shelves
                </button>
                {shelves.map((shelf) => (
                  <button
                    key={shelf.id}
                    type="button"
                    className={`filter-chip filter-chip--subtle ${
                      shelfFilter === shelf.id ? 'active' : ''
                    }`}
                    onClick={() => setShelfFilter(shelf.id)}
                  >
                    {shelf.name}
                  </button>
                ))}
                {unplacedCount > 0 && (
                  <button
                    type="button"
                    className={`filter-chip filter-chip--subtle ${
                      shelfFilter === 'unplaced' ? 'active' : ''
                    }`}
                    onClick={() => {
                      setShelfFilter('unplaced');
                      setView('list');
                    }}
                  >
                    Unplaced ({unplacedCount})
                  </button>
                )}

                {hasActiveFilters && (
                  <button
                    type="button"
                    className="filter-chip filter-chip--clear"
                    onClick={clearAllFilters}
                  >
                    <X size={11} />
                    <span>Reset</span>
                  </button>
                )}
              </div>

              {/* Quick note-match banner when searching while on Shelves view */}
              {searchQuery.trim() && view === 'shelves' && (
                <div className="reader-search-banner">
                  <span>
                    Showing <strong>{filteredBooks.length}</strong>{' '}
                    {filteredBooks.length === 1 ? 'match' : 'matches'} for “{searchQuery.trim()}”
                  </span>
                  <button
                    type="button"
                    className="btn btn--ghost btn--xs"
                    onClick={() => setView('list')}
                  >
                    View snippets in Books →
                  </button>
                </div>
              )}
            </section>

            {/* VIEW 1: Read-Only Interactive 2D Shelves */}
            {view === 'shelves' && (
              <section className="reader-shelves-section">
                <div className="reader-zoom-strip">
                  <span className="reader-zoom-hint">
                    Tap any spine to view notes, reading status &amp; loans
                  </span>

                  <div className="topbar__group">
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={pxPerCm <= MIN_PX_PER_CM}
                      onClick={() => setPxPerCm((v) => Math.max(MIN_PX_PER_CM, v - 2))}
                      aria-label="Zoom out"
                    >
                      <ZoomOut size={14} />
                    </button>
                    <span className="reader-scale-label mono">1cm={pxPerCm}px</span>
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={pxPerCm >= MAX_PX_PER_CM}
                      onClick={() => setPxPerCm((v) => Math.min(MAX_PX_PER_CM, v + 2))}
                      aria-label="Zoom in"
                    >
                      <ZoomIn size={14} />
                    </button>
                    <button
                      type="button"
                      className="btn btn--ghost btn--xs"
                      onClick={handleZoomFit}
                      title="Fit shelves to screen width"
                    >
                      <Maximize size={12} />
                      <span>Fit</span>
                    </button>
                  </div>
                </div>

                <div className="reader-shelves-grid">
                  {visibleShelves.map((shelf) => {
                    const placedBooks = getPlacedBookRects(shelf.id, placements, bookMap);
                    const stats = computeShelfStats(shelf, placements, bookMap);
                    return (
                      <ReadOnlyShelfCard
                        key={shelf.id}
                        shelf={shelf}
                        placedBooks={placedBooks}
                        stats={stats}
                        pxPerCm={pxPerCm}
                        highlightedBookId={highlightedBookId}
                        activeBookId={selectedBookId}
                        matchedBookIds={matchedBookIds}
                        onTapBook={(id) => setSelectedBookId(id)}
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

            {/* VIEW 2: Mobile-Friendly Book List */}
            {view === 'list' && (
              <section className="reader-book-list" aria-label="Book catalog">
                {filteredBooks.length === 0 ? (
                  <div className="reader-empty-state">
                    <BookOpen size={24} />
                    <p>No books match your current search or filters.</p>
                    {hasActiveFilters && (
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        onClick={clearAllFilters}
                      >
                        Reset Filters
                      </button>
                    )}
                  </div>
                ) : (
                  filteredBooks.map((book) => {
                    const placement = placementByBookId.get(book.id);
                    const shelf = placement ? shelfMap.get(placement.shelfId) : null;
                    const bookNotes = notesByBookId.get(book.id) ?? [];
                    const snippets = matchedSnippetsByBook.get(book.id) ?? [];
                    const status: ReadingStatus = book.reading_status ?? 'unread';

                    return (
                      <article
                        key={book.id}
                        className="reader-book-card"
                        onClick={() => setSelectedBookId(book.id)}
                      >
                        <div className="reader-book-card__top">
                          <div
                            className="reader-book-card__spine"
                            style={{
                              backgroundColor: book.color,
                              width: `${Math.max(10, Math.min(20, Math.round(book.width * 3.5)))}px`,
                            }}
                          />

                          <div className="reader-book-card__info">
                            <h3 className="reader-book-card__title">{book.title}</h3>
                            <div className="reader-book-card__meta mono">
                              {formatCm(book.height)} × {formatCm(book.width)} ×{' '}
                              {formatCm(book.depth)} cm
                            </div>

                            <div className="reader-book-card__tags">
                              <span className={`status-pill status-pill--${status}`}>
                                {status === 'reading'
                                  ? 'Reading'
                                  : status === 'finished'
                                  ? 'Finished'
                                  : 'Unread'}
                              </span>

                              {shelf ? (
                                <span className="location-pill">
                                  {shelf.name} ·{' '}
                                  {placement?.orientation === 'vertical'
                                    ? 'Standing'
                                    : 'Flat'}
                                </span>
                              ) : (
                                <span className="location-pill location-pill--unplaced">
                                  Unplaced
                                </span>
                              )}

                              {book.loaned_to && (
                                <span className="loan-pill">
                                  <HandHeart size={10} />
                                  {book.loaned_to}
                                </span>
                              )}

                              {bookNotes.length > 0 && (
                                <span className="notes-count-pill">
                                  <MessageSquareText size={10} />
                                  {bookNotes.length}
                                </span>
                              )}
                            </div>
                          </div>

                          {placement && (
                            <button
                              type="button"
                              className="btn btn--secondary btn--xs reader-locate-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleLocateOnShelf(book.id);
                              }}
                              title="Scroll to shelf and highlight spine"
                            >
                              <Crosshair size={13} />
                              <span>Locate</span>
                            </button>
                          )}
                        </div>

                        {/* Matching note/quote snippets when searching */}
                        {snippets.length > 0 && (
                          <div className="reader-snippet-list">
                            {snippets.slice(0, 2).map((s) => (
                              <div key={s.id} className="reader-snippet">
                                <span className={`note-badge note-badge--${s.type}`}>
                                  {s.type}
                                </span>
                                {s.page_number && (
                                  <span className="note-page-tag mono">
                                    p. {s.page_number}
                                  </span>
                                )}
                                <span className="reader-snippet__text">{s.snippet}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </article>
                    );
                  })
                )}
              </section>
            )}
          </>
        )}
      </main>

      {/* Subtle Footer with Admin Link */}
      <footer className="reader-footer">
        <span className="reader-footer__stats">
          {books.length} books · {notes.length} notes · {finishedCount} finished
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

      {/* Book Detail Drawer */}
      {selectedBook && (
        <BookDetailDrawer
          book={selectedBook}
          placement={selectedPlacement}
          shelf={selectedShelf}
          notes={selectedNotes}
          writesLocked={writesLocked}
          onUnlocked={() =>
            setAuthInfo((prev) => ({ ...prev, authenticated: true }))
          }
          onBookUpdated={handleBookUpdated}
          onNoteCreated={handleNoteCreated}
          onNoteUpdated={handleNoteUpdated}
          onNoteDeleted={handleNoteDeleted}
          onLocateOnShelf={handleLocateOnShelf}
          onClose={() => setSelectedBookId(null)}
        />
      )}

      {/* Bookstore Fit Check Modal */}
      {showFitCheck && (
        <FitCheckModal
          shelves={shelves}
          placements={placements}
          bookMap={bookMap}
          onClose={() => setShowFitCheck(false)}
        />
      )}
    </div>
  );
};
