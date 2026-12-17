import React from 'react';
import {
  AlertTriangle,
  BookOpen,
  Copy,
  CornerUpLeft,
  HandHeart,
  Pencil,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import { formatCm, getBookDepthOverhang } from '../engine/physics';
import { getRenderedSpineColor } from '../engine/spineColor';
import type { Book, Placement, Shelf } from '../types';

interface BookInspectBarProps {
  book: Book;
  placement: Placement | null;
  shelf: Shelf | null;
  editMode: boolean;
  onOpenDetails: () => void;
  onRotate: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onReturnToInventory: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export const BookInspectBar: React.FC<BookInspectBarProps> = React.memo(({
  book,
  placement,
  shelf,
  editMode,
  onOpenDetails,
  onRotate,
  onEdit,
  onDuplicate,
  onReturnToInventory,
  onDelete,
  onClose,
}) => {
  const overhang = shelf ? getBookDepthOverhang(book, shelf) : 0;
  const status = book.reading_status ?? 'unread';

  return (
    <div className="selection-bar" role="region" aria-label="Selected Book Summary">
      <div className="selection-bar__info">
        <span
          className="selection-bar__swatch"
          style={{ backgroundColor: getRenderedSpineColor(book.color) }}
        />
        <div className="selection-bar__text">
          <div className="selection-bar__title-row">
            <strong>{book.title}</strong>
            {shelf && placement && (
              <span className="selection-bar__pill">
                {shelf.name} ·{' '}
                {placement.orientation === 'vertical' ? 'Standing' : 'Lying Flat'}
              </span>
            )}
            {status !== 'unread' && (
              <span className={`status-pill status-pill--${status}`}>
                {status === 'reading' ? 'Reading' : 'Finished'}
              </span>
            )}
            {book.loaned_to && (
              <span className="loan-pill">
                <HandHeart size={10} />
                {book.loaned_to}
              </span>
            )}
          </div>
          <div className="selection-bar__sub mono">
            {formatCm(book.height)} × {formatCm(book.width)} × {formatCm(book.depth)} cm
          </div>
        </div>

        {overhang > 0 && (
          <div className="selection-bar__depth selection-bar__depth--warn">
            <AlertTriangle size={14} />
            <span>
              Overhang <strong className="mono">+{formatCm(overhang)} cm</strong>
            </span>
          </div>
        )}
      </div>

      <div className="selection-bar__actions">
        <button
          type="button"
          className="btn btn--primary btn--sm"
          onClick={onOpenDetails}
        >
          <BookOpen size={14} />
          <span>Details</span>
        </button>

        {editMode && placement && (
          <>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={onRotate}
              title="Rotate standing or flat"
            >
              <RotateCw size={14} />
              <span>Rotate</span>
            </button>

            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={onEdit}
              title="Edit book details"
            >
              <Pencil size={14} />
              <span>Edit</span>
            </button>

            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={onDuplicate}
              title="Duplicate book to inventory"
            >
              <Copy size={14} />
              <span>Duplicate</span>
            </button>

            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={onReturnToInventory}
              title="Return to unplaced inventory"
            >
              <CornerUpLeft size={14} />
              <span>Unplace</span>
            </button>

            <button
              type="button"
              className="btn btn--danger-ghost btn--sm"
              onClick={onDelete}
              title="Delete book"
              aria-label={`Delete ${book.title}`}
            >
              <Trash2 size={14} />
            </button>
          </>
        )}

        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          title="Close summary"
          aria-label="Close summary"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
});
