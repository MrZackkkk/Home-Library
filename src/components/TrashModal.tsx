import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  RotateCcw,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { ApiError, fetchAdminTrash } from '../api/client';
import { formatCm } from '../engine/physics';
import type { DeletedBookSummary } from '../types';

interface TrashModalProps {
  onRestore: (bookId: string, onDone?: () => void) => void;
  onPurge: (bookId: string, onDone?: () => void) => void;
  onUnauthorized: () => void;
  onClose: () => void;
}

export const TrashModal: React.FC<TrashModalProps> = ({
  onRestore,
  onPurge,
  onUnauthorized,
  onClose,
}) => {
  const [items, setItems] = useState<DeletedBookSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmPurgeId, setConfirmPurgeId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadTrash = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminTrash();
      setItems(res.books);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(err instanceof Error ? err.message : 'Failed to load deleted books.');
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    void loadTrash();
  }, [loadTrash]);

  const handleRestore = (bookId: string) => {
    setBusyId(bookId);
    onRestore(bookId, () => {
      setItems((prev) => prev.filter((b) => b.id !== bookId));
      setBusyId(null);
    });
  };

  const handlePurge = (bookId: string) => {
    setBusyId(bookId);
    setConfirmPurgeId(null);
    onPurge(bookId, () => {
      setItems((prev) => prev.filter((b) => b.id !== bookId));
      setBusyId(null);
    });
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Deleted Books Trash"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card modal-card--trash">
        <div className="modal-card__header">
          <div className="modal-card__title">
            <Trash2 size={17} />
            <h2>Trash · Deleted Books</h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close Trash modal"
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-card__body">
          <p className="modal-intro">
            Soft-deleted books remain here with their reading notes and quotes preserved.
            Restore any book back to your inventory, or permanently purge it to free database
            space.
          </p>

          {loading ? (
            <div className="trash-state">
              <Loader2 size={20} className="spin" />
              <span>Loading deleted books…</span>
            </div>
          ) : error ? (
            <div className="trash-state trash-state--error" role="alert">
              <AlertTriangle size={18} />
              <span>{error}</span>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => void loadTrash()}
              >
                Retry
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="trash-state">
              <Trash2 size={22} />
              <span>Trash is empty.</span>
            </div>
          ) : (
            <div className="trash-list">
              {items.map((book) => {
                const isBusy = busyId === book.id;
                const isConfirming = confirmPurgeId === book.id;
                const deletedLabel = book.deleted_at
                  ? book.deleted_at.slice(0, 10)
                  : '';

                return (
                  <div key={book.id} className="trash-item">
                    <span
                      className="trash-item__swatch"
                      style={{ backgroundColor: book.color }}
                    />
                    <div className="trash-item__meta">
                      <div className="trash-item__title">{book.title}</div>
                      <div className="trash-item__sub mono">
                        {formatCm(book.height)} × {formatCm(book.width)} ×{' '}
                        {formatCm(book.depth)} cm
                        {deletedLabel ? ` · Deleted ${deletedLabel}` : ''}
                      </div>
                      {book.notes_count > 0 && (
                        <div className="trash-item__notes">
                          <StickyNote size={11} />
                          <span>
                            {book.notes_count}{' '}
                            {book.notes_count === 1 ? 'note' : 'notes'} preserved
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="trash-item__actions">
                      {isConfirming ? (
                        <>
                          <button
                            type="button"
                            className="btn btn--danger-ghost btn--xs"
                            disabled={isBusy}
                            onClick={() => handlePurge(book.id)}
                          >
                            Confirm Purge
                          </button>
                          <button
                            type="button"
                            className="btn btn--ghost btn--xs"
                            disabled={isBusy}
                            onClick={() => setConfirmPurgeId(null)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn btn--secondary btn--xs"
                            disabled={isBusy}
                            onClick={() => handleRestore(book.id)}
                            title="Restore book and its notes to inventory"
                          >
                            <RotateCcw size={12} />
                            <span>Restore</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn--danger-ghost btn--xs"
                            disabled={isBusy}
                            onClick={() => setConfirmPurgeId(book.id)}
                            title="Permanently delete book and its notes"
                          >
                            <Trash2 size={12} />
                            <span>Purge</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="modal-card__footer">
            <span className="shelf-edit-derived mono">
              {items.length} {items.length === 1 ? 'book' : 'books'} in trash
            </span>
            <button type="button" className="btn btn--secondary btn--sm" onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
