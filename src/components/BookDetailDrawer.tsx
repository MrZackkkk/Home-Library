import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Crosshair,
  HandHeart,
  Lightbulb,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  Quote,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  ApiError,
  createBookNote,
  deleteBookNote,
  loginAdmin,
  updateBookLoan,
  updateBookNote,
  updateBookReading,
} from '../api/client';
import { formatCm, getBookDepthOverhang } from '../engine/physics';
import type {
  Book,
  BookNote,
  NoteType,
  Placement,
  ReadingStatus,
  Shelf,
} from '../types';

interface BookDetailDrawerProps {
  book: Book;
  placement: Placement | null;
  shelf: Shelf | null;
  notes: BookNote[];
  writesLocked: boolean;
  onUnlocked: () => void;
  onBookUpdated: (updated: Book) => void;
  onNoteCreated: (note: BookNote) => void;
  onNoteUpdated: (note: BookNote) => void;
  onNoteDeleted: (noteId: string) => void;
  onLocateOnShelf: (bookId: string) => void;
  onClose: () => void;
}

const STATUS_OPTIONS: { value: ReadingStatus; label: string }[] = [
  { value: 'unread', label: 'Unread' },
  { value: 'reading', label: 'Reading' },
  { value: 'finished', label: 'Finished' },
];

const NOTE_TYPE_OPTIONS: { value: NoteType; label: string }[] = [
  { value: 'note', label: 'Note' },
  { value: 'quote', label: 'Quote' },
  { value: 'thought', label: 'Thought' },
];

function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return iso;
  }
}

export const BookDetailDrawer: React.FC<BookDetailDrawerProps> = ({
  book,
  placement,
  shelf,
  notes,
  writesLocked,
  onUnlocked,
  onBookUpdated,
  onNoteCreated,
  onNoteUpdated,
  onNoteDeleted,
  onLocateOnShelf,
  onClose,
}) => {
  // Reading status state
  const [readingStatus, setReadingStatus] = useState<ReadingStatus>(
    book.reading_status ?? 'unread'
  );
  const [startedAt, setStartedAt] = useState<string>(book.started_at ?? '');
  const [finishedAt, setFinishedAt] = useState<string>(book.finished_at ?? '');
  const [savingReading, setSavingReading] = useState(false);

  // Loan state
  const [showLoanForm, setShowLoanForm] = useState(false);
  const [loanedTo, setLoanedTo] = useState<string>(book.loaned_to ?? '');
  const [loanedAt, setLoanedAt] = useState<string>(book.loaned_at ?? todayDateStr());
  const [savingLoan, setSavingLoan] = useState(false);

  // New note form state
  const [noteType, setNoteType] = useState<NoteType>('note');
  const [notePage, setNotePage] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  // Editing existing note state
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editType, setEditType] = useState<NoteType>('note');
  const [editPage, setEditPage] = useState('');
  const [editContent, setEditContent] = useState('');

  // Quick unlock when PROTECT_USER_WRITES=true
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlocking, setUnlocking] = useState(false);

  // Feedback
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedFeedback, setSavedFeedback] = useState<string | null>(null);

  useEffect(() => {
    setReadingStatus(book.reading_status ?? 'unread');
    setStartedAt(book.started_at ?? '');
    setFinishedAt(book.finished_at ?? '');
    setLoanedTo(book.loaned_to ?? '');
    setLoanedAt(book.loaned_at ?? todayDateStr());
    setShowLoanForm(false);
    setEditingNoteId(null);
    setErrorMsg(null);
  }, [book.id, book.reading_status, book.started_at, book.finished_at, book.loaned_to, book.loaned_at]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const flashSaved = (msg: string) => {
    setSavedFeedback(msg);
    window.setTimeout(() => {
      setSavedFeedback((cur) => (cur === msg ? null : cur));
    }, 2000);
  };

  const handleApiError = (err: unknown) => {
    if (err instanceof ApiError) {
      setErrorMsg(err.message);
    } else {
      setErrorMsg('Could not save changes. Please try again.');
    }
  };

  const persistReading = async (
    nextStatus: ReadingStatus,
    nextStarted: string,
    nextFinished: string
  ) => {
    if (writesLocked) return;
    setSavingReading(true);
    setErrorMsg(null);
    try {
      const updated = await updateBookReading(book.id, {
        reading_status: nextStatus,
        started_at: nextStarted.trim() || null,
        finished_at: nextFinished.trim() || null,
      });
      onBookUpdated(updated);
      flashSaved('Reading status saved');
    } catch (err) {
      handleApiError(err);
    } finally {
      setSavingReading(false);
    }
  };

  const handleStatusChange = (nextStatus: ReadingStatus) => {
    let nextStarted = startedAt;
    let nextFinished = finishedAt;
    if (nextStatus === 'reading' && !nextStarted) {
      nextStarted = todayDateStr();
    }
    if (nextStatus === 'finished' && !nextFinished) {
      nextFinished = todayDateStr();
    }
    setReadingStatus(nextStatus);
    setStartedAt(nextStarted);
    setFinishedAt(nextFinished);
    void persistReading(nextStatus, nextStarted, nextFinished);
  };

  const handleSaveLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    const borrower = loanedTo.trim();
    if (!borrower) {
      setErrorMsg('Enter the name of the person borrowing this book.');
      return;
    }
    setSavingLoan(true);
    setErrorMsg(null);
    try {
      const updated = await updateBookLoan(book.id, {
        loaned_to: borrower,
        loaned_at: loanedAt.trim() || todayDateStr(),
      });
      onBookUpdated(updated);
      setShowLoanForm(false);
      flashSaved(`Loaned to ${borrower}`);
    } catch (err) {
      handleApiError(err);
    } finally {
      setSavingLoan(false);
    }
  };

  const handleMarkReturned = async () => {
    setSavingLoan(true);
    setErrorMsg(null);
    try {
      const updated = await updateBookLoan(book.id, {
        loaned_to: null,
        loaned_at: null,
      });
      onBookUpdated(updated);
      setLoanedTo('');
      setShowLoanForm(false);
      flashSaved('Marked as returned');
    } catch (err) {
      handleApiError(err);
    } finally {
      setSavingLoan(false);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = noteContent.trim();
    if (!text) return;
    setSavingNote(true);
    setErrorMsg(null);
    try {
      const created = await createBookNote(book.id, {
        type: noteType,
        content: text,
        page_number: notePage.trim() || null,
      });
      onNoteCreated(created);
      setNoteContent('');
      setNotePage('');
      flashSaved('Entry added');
    } catch (err) {
      handleApiError(err);
    } finally {
      setSavingNote(false);
    }
  };

  const startEditNote = (note: BookNote) => {
    setEditingNoteId(note.id);
    setEditType(note.type);
    setEditPage(note.page_number ?? '');
    setEditContent(note.content);
    setErrorMsg(null);
  };

  const handleSaveEditNote = async (noteId: string) => {
    const text = editContent.trim();
    if (!text) {
      setErrorMsg('Note content cannot be empty.');
      return;
    }
    setSavingNote(true);
    setErrorMsg(null);
    try {
      const updated = await updateBookNote(noteId, {
        type: editType,
        content: text,
        page_number: editPage.trim() || null,
      });
      onNoteUpdated(updated);
      setEditingNoteId(null);
      flashSaved('Entry updated');
    } catch (err) {
      handleApiError(err);
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    setSavingNote(true);
    setErrorMsg(null);
    try {
      await deleteBookNote(noteId);
      onNoteDeleted(noteId);
      if (editingNoteId === noteId) setEditingNoteId(null);
      flashSaved('Entry deleted');
    } catch (err) {
      handleApiError(err);
    } finally {
      setSavingNote(false);
    }
  };

  const handleQuickUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockPassword) return;
    setUnlocking(true);
    setErrorMsg(null);
    try {
      await loginAdmin(unlockPassword);
      setUnlockPassword('');
      onUnlocked();
      flashSaved('Editing unlocked');
    } catch (err) {
      handleApiError(err);
    } finally {
      setUnlocking(false);
    }
  };

  const overhang = shelf ? getBookDepthOverhang(book, shelf) : 0;

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Details for ${book.title}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="drawer-sheet">
        <div className="drawer-handle" aria-hidden="true" />

        {/* Drawer Header */}
        <div className="drawer-header">
          <div className="drawer-header__main">
            <span
              className="drawer-book-swatch"
              style={{ backgroundColor: book.color }}
            />
            <div className="drawer-header__text">
              <h2 className="drawer-title">{book.title}</h2>
              <div className="drawer-meta-row">
                <span className="mono drawer-dims">
                  {formatCm(book.height)} × {formatCm(book.width)} × {formatCm(book.depth)} cm
                </span>
                <span className="drawer-dot">·</span>
                <span className="drawer-location">
                  {shelf && placement
                    ? `${shelf.name} (${placement.orientation === 'vertical' ? 'Standing' : 'Lying Flat'})`
                    : 'Unplaced'}
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            className="icon-btn icon-btn--lg"
            onClick={onClose}
            aria-label="Close drawer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Location & Depth Quick Strip */}
        <div className="drawer-quick-strip">
          {shelf && (
            <div
              className={`drawer-depth-pill ${
                overhang > 0 ? 'drawer-depth-pill--warn' : 'drawer-depth-pill--ok'
              }`}
            >
              {overhang > 0 ? (
                <>
                  <AlertTriangle size={13} />
                  <span>Overhangs shelf by +{formatCm(overhang)} cm</span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={13} />
                  <span>Fits depth ({formatCm(shelf.depth)} cm shelf)</span>
                </>
              )}
            </div>
          )}

          {placement && (
            <button
              type="button"
              className="btn btn--secondary btn--xs"
              onClick={() => {
                onClose();
                onLocateOnShelf(book.id);
              }}
            >
              <Crosshair size={13} />
              <span>Locate on Shelf</span>
            </button>
          )}
        </div>

        {/* Scrollable Drawer Body */}
        <div className="drawer-body">
          {savedFeedback && (
            <div className="drawer-toast-inline">
              <Check size={13} />
              <span>{savedFeedback}</span>
            </div>
          )}

          {errorMsg && <div className="drawer-error-banner">{errorMsg}</div>}

          {writesLocked && (
            <div className="drawer-lock-banner">
              <div className="drawer-lock-banner__top">
                <Lock size={14} />
                <span>
                  Editing notes, reading status, and loans is protected. Sign in to make changes.
                </span>
              </div>
              <form onSubmit={handleQuickUnlock} className="drawer-lock-form">
                <input
                  type="password"
                  placeholder="Admin password"
                  value={unlockPassword}
                  onChange={(e) => setUnlockPassword(e.target.value)}
                  autoComplete="current-password"
                />
                <button
                  type="submit"
                  className="btn btn--primary btn--sm"
                  disabled={unlocking || !unlockPassword}
                >
                  {unlocking ? 'Signing in…' : 'Unlock'}
                </button>
              </form>
            </div>
          )}

          {/* Reading Status Section */}
          <section className="drawer-section">
            <div className="drawer-section__header">
              <h3 className="drawer-section__title">
                <BookOpen size={14} />
                <span>Reading Status</span>
              </h3>
              {savingReading && <span className="drawer-saving-tag">Saving…</span>}
            </div>

            <div className="status-segmented" role="radiogroup" aria-label="Reading status">
              {STATUS_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={readingStatus === opt.value}
                  disabled={writesLocked || savingReading}
                  className={`status-segmented__btn status-segmented__btn--${opt.value} ${
                    readingStatus === opt.value ? 'active' : ''
                  }`}
                  onClick={() => handleStatusChange(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="drawer-dates-grid">
              <label className="form-field">
                <span>
                  <Calendar size={11} /> Started
                </span>
                <input
                  type="date"
                  value={startedAt}
                  disabled={writesLocked || savingReading}
                  onChange={(e) => {
                    const val = e.target.value;
                    setStartedAt(val);
                    void persistReading(readingStatus, val, finishedAt);
                  }}
                />
              </label>

              <label className="form-field">
                <span>
                  <Calendar size={11} /> Finished
                </span>
                <input
                  type="date"
                  value={finishedAt}
                  disabled={writesLocked || savingReading}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFinishedAt(val);
                    void persistReading(readingStatus, startedAt, val);
                  }}
                />
              </label>
            </div>
          </section>

          {/* Loan Tracker Section */}
          <section className="drawer-section">
            <div className="drawer-section__header">
              <h3 className="drawer-section__title">
                <HandHeart size={14} />
                <span>Loan Tracker</span>
              </h3>
            </div>

            {book.loaned_to && !showLoanForm ? (
              <div className="loan-active-card">
                <div className="loan-active-card__info">
                  <span className="loan-badge">Loaned Out</span>
                  <div>
                    <strong>{book.loaned_to}</strong>
                    {book.loaned_at && (
                      <span className="loan-active-card__date mono">
                        Since {book.loaned_at}
                      </span>
                    )}
                  </div>
                </div>
                {!writesLocked && (
                  <div className="loan-active-card__actions">
                    <button
                      type="button"
                      className="btn btn--ghost btn--xs"
                      onClick={() => {
                        setLoanedTo(book.loaned_to ?? '');
                        setLoanedAt(book.loaned_at ?? todayDateStr());
                        setShowLoanForm(true);
                      }}
                    >
                      <Pencil size={12} />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn--primary btn--xs"
                      disabled={savingLoan}
                      onClick={handleMarkReturned}
                    >
                      <RotateCcw size={12} />
                      <span>Mark Returned</span>
                    </button>
                  </div>
                )}
              </div>
            ) : showLoanForm ? (
              <form onSubmit={handleSaveLoan} className="loan-form">
                <div className="loan-form__grid">
                  <label className="form-field">
                    <span>Borrowed by</span>
                    <input
                      type="text"
                      placeholder="Friend's name"
                      value={loanedTo}
                      onChange={(e) => setLoanedTo(e.target.value)}
                      maxLength={100}
                      autoFocus
                    />
                  </label>
                  <label className="form-field">
                    <span>Date loaned</span>
                    <input
                      type="date"
                      value={loanedAt}
                      onChange={(e) => setLoanedAt(e.target.value)}
                    />
                  </label>
                </div>
                <div className="loan-form__actions">
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => setShowLoanForm(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="btn btn--primary btn--sm"
                    disabled={savingLoan || !loanedTo.trim()}
                  >
                    {savingLoan ? 'Saving…' : 'Save Loan'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="loan-empty-row">
                <span className="loan-empty-text">Currently in your library</span>
                {!writesLocked && (
                  <button
                    type="button"
                    className="btn btn--secondary btn--xs"
                    onClick={() => {
                      setLoanedTo('');
                      setLoanedAt(todayDateStr());
                      setShowLoanForm(true);
                    }}
                  >
                    <HandHeart size={12} />
                    <span>Lend Book</span>
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Notes & Quotes Section */}
          <section className="drawer-section">
            <div className="drawer-section__header">
              <h3 className="drawer-section__title">
                <Quote size={14} />
                <span>Notes &amp; Quotes</span>
                <span className="tab-count mono">{notes.length}</span>
              </h3>
            </div>

            {!writesLocked && (
              <form onSubmit={handleAddNote} className="note-composer">
                <div className="note-composer__controls">
                  <div className="note-type-pills">
                    {NOTE_TYPE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`note-type-pill note-type-pill--${opt.value} ${
                          noteType === opt.value ? 'active' : ''
                        }`}
                        onClick={() => setNoteType(opt.value)}
                      >
                        {opt.value === 'quote' && <Quote size={11} />}
                        {opt.value === 'note' && <MessageSquare size={11} />}
                        {opt.value === 'thought' && <Lightbulb size={11} />}
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>

                  <input
                    type="text"
                    className="note-page-input mono"
                    placeholder="Page #"
                    value={notePage}
                    onChange={(e) => setNotePage(e.target.value)}
                    maxLength={24}
                    aria-label="Page number (optional)"
                  />
                </div>

                <textarea
                  className="note-textarea"
                  rows={3}
                  placeholder={
                    noteType === 'quote'
                      ? 'Save a memorable quote from this book…'
                      : noteType === 'thought'
                      ? 'Jot down a reflection or takeaway…'
                      : 'Add a personal note…'
                  }
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                />

                <div className="note-composer__footer">
                  <button
                    type="submit"
                    className="btn btn--primary btn--sm"
                    disabled={savingNote || !noteContent.trim()}
                  >
                    <Plus size={14} />
                    <span>Add {noteType === 'quote' ? 'Quote' : noteType === 'thought' ? 'Thought' : 'Note'}</span>
                  </button>
                </div>
              </form>
            )}

            <div className="notes-list">
              {notes.length === 0 ? (
                <p className="notes-empty">
                  No notes or quotes yet for this book.
                </p>
              ) : (
                notes.map((note) => {
                  const isEditing = editingNoteId === note.id;

                  if (isEditing) {
                    return (
                      <div key={note.id} className="note-card note-card--editing">
                        <div className="note-composer__controls">
                          <div className="note-type-pills">
                            {NOTE_TYPE_OPTIONS.map((opt) => (
                              <button
                                key={opt.value}
                                type="button"
                                className={`note-type-pill note-type-pill--${opt.value} ${
                                  editType === opt.value ? 'active' : ''
                                }`}
                                onClick={() => setEditType(opt.value)}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                          <input
                            type="text"
                            className="note-page-input mono"
                            placeholder="Page #"
                            value={editPage}
                            onChange={(e) => setEditPage(e.target.value)}
                            maxLength={24}
                          />
                        </div>
                        <textarea
                          className="note-textarea"
                          rows={3}
                          value={editContent}
                          onChange={(e) => setEditContent(e.target.value)}
                        />
                        <div className="note-card__edit-actions">
                          <button
                            type="button"
                            className="btn btn--ghost btn--xs"
                            onClick={() => setEditingNoteId(null)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="btn btn--primary btn--xs"
                            disabled={savingNote || !editContent.trim()}
                            onClick={() => handleSaveEditNote(note.id)}
                          >
                            <Check size={12} />
                            <span>Save</span>
                          </button>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <article
                      key={note.id}
                      className={`note-card note-card--${note.type}`}
                    >
                      <div className="note-card__top">
                        <div className="note-card__badges">
                          <span className={`note-badge note-badge--${note.type}`}>
                            {note.type}
                          </span>
                          {note.page_number && (
                            <span className="note-page-tag mono">
                              p. {note.page_number}
                            </span>
                          )}
                          <span className="note-timestamp">
                            {formatTimestamp(note.created_at)}
                          </span>
                        </div>

                        {!writesLocked && (
                          <div className="note-card__actions">
                            <button
                              type="button"
                              className="icon-btn"
                              onClick={() => startEditNote(note)}
                              title="Edit entry"
                              aria-label="Edit entry"
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              className="icon-btn icon-btn--danger"
                              onClick={() => handleDeleteNote(note.id)}
                              title="Delete entry"
                              aria-label="Delete entry"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        )}
                      </div>

                      <p
                        className={`note-card__content ${
                          note.type === 'quote' ? 'note-card__content--quote' : ''
                        }`}
                      >
                        {note.content}
                      </p>
                    </article>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
