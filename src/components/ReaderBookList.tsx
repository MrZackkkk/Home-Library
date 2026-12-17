import React from 'react';
import {
  BookOpen,
  Crosshair,
  HandHeart,
  MessageSquareText,
} from 'lucide-react';
import { formatCm } from '../engine/physics';
import { getRenderedSpineColor } from '../engine/spineColor';
import type { MatchingNoteSnippet } from '../hooks/useLibraryWorkspace';
import type {
  Book,
  BookNote,
  Placement,
  ReadingStatus,
  Shelf,
} from '../types';

interface ReaderBookListProps {
  books: Book[];
  placementByBookId: Map<string, Placement>;
  shelfMap: Map<string, Shelf>;
  notesByBookId: Map<string, BookNote[]>;
  matchedSnippetsByBook: Map<string, MatchingNoteSnippet[]>;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
  onSelectBook: (bookId: string) => void;
  onLocateBook: (bookId: string) => void;
}

export const ReaderBookList: React.FC<ReaderBookListProps> = ({
  books,
  placementByBookId,
  shelfMap,
  notesByBookId,
  matchedSnippetsByBook,
  hasActiveFilters,
  onClearFilters,
  onSelectBook,
  onLocateBook,
}) => {
  if (books.length === 0) {
    return (
      <section className="reader-book-list" aria-label="Book catalog">
        <div className="reader-empty-state">
          <BookOpen size={24} />
          <p>No books match your current search or filters.</p>
          {hasActiveFilters && (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={onClearFilters}
            >
              Reset Filters
            </button>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="reader-book-list" aria-label="Book catalog">
      {books.map((book) => {
        const placement = placementByBookId.get(book.id);
        const shelf = placement ? shelfMap.get(placement.shelfId) : null;
        const bookNotes = notesByBookId.get(book.id) ?? [];
        const snippets = matchedSnippetsByBook.get(book.id) ?? [];
        const status: ReadingStatus = book.reading_status ?? 'unread';

        return (
          <article
            key={book.id}
            className="reader-book-card"
            onClick={() => onSelectBook(book.id)}
          >
            <div className="reader-book-card__top">
              <div
                className="reader-book-card__spine"
                style={{
                  backgroundColor: getRenderedSpineColor(book.color),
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
                      {placement?.orientation === 'vertical' ? 'Standing' : 'Flat'}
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
                    onLocateBook(book.id);
                  }}
                  title="Scroll to shelf and highlight spine"
                >
                  <Crosshair size={13} />
                  <span>Locate</span>
                </button>
              )}
            </div>

            {snippets.length > 0 && (
              <div className="reader-snippet-list">
                {snippets.slice(0, 2).map((s) => (
                  <div key={s.id} className="reader-snippet">
                    <span className={`note-badge note-badge--${s.type}`}>{s.type}</span>
                    {s.page_number && (
                      <span className="note-page-tag mono">p. {s.page_number}</span>
                    )}
                    <span className="reader-snippet__text">{s.snippet}</span>
                  </div>
                ))}
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
};
