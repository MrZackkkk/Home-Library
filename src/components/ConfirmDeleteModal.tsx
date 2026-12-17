import React, { useEffect } from 'react';
import { Trash2, X } from 'lucide-react';
import type { Book } from '../types';

interface ConfirmDeleteModalProps {
  book: Book;
  notesCount: number;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  book,
  notesCount,
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Delete ${book.title}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="modal-card modal-card--narrow">
        <div className="modal-card__header">
          <div className="modal-card__title">
            <Trash2 size={16} />
            <h2>Delete Book</h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onCancel}
            aria-label="Cancel delete"
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-card__body">
          <p className="modal-intro">
            Permanently delete <strong>“{book.title}”</strong>?
            {notesCount > 0
              ? ` This will also permanently remove its ${notesCount} ${
                  notesCount === 1 ? 'note' : 'notes'
                } and shelf placement.`
              : ' This cannot be undone.'}
          </p>

          <div className="modal-card__footer modal-card__footer--end">
            <button type="button" className="btn btn--ghost" onClick={onCancel}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn--danger"
              onClick={onConfirm}
              autoFocus
            >
              <Trash2 size={14} />
              <span>Delete</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
