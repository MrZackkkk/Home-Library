import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  CornerUpLeft,
  Pencil,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import { formatCm, getBookDepthOverhang } from '../engine/physics';
import type { Book, Placement, Shelf } from '../types';

interface SelectionBarProps {
  book: Book;
  placement: Placement;
  shelf: Shelf;
  onRotate: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onReturnToInventory: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export const SelectionBar: React.FC<SelectionBarProps> = React.memo(({
  book,
  placement,
  shelf,
  onRotate,
  onEdit,
  onDuplicate,
  onReturnToInventory,
  onDelete,
  onClose,
}) => {
  const overhang = getBookDepthOverhang(book, shelf);

  return (
    <div className="selection-bar" role="region" aria-label="Selected Book Inspector">
      <div className="selection-bar__info">
        <span
          className="selection-bar__swatch"
          style={{ backgroundColor: book.color }}
        />
        <div className="selection-bar__text">
          <div className="selection-bar__title-row">
            <strong>{book.title}</strong>
            <span className="selection-bar__pill">
              {shelf.name} ·{' '}
              {placement.orientation === 'vertical' ? 'Standing' : 'Lying Flat'}
            </span>
          </div>
          <div className="selection-bar__sub mono">
            H {formatCm(book.height)} × W {formatCm(book.width)} × D{' '}
            {formatCm(book.depth)} cm · Pos ({formatCm(placement.x)},{' '}
            {formatCm(placement.y)}) cm
          </div>
        </div>

        {overhang > 0 ? (
          <div className="selection-bar__depth selection-bar__depth--warn">
            <AlertTriangle size={14} />
            <span>
              Overhang: <strong className="mono">+{formatCm(overhang)} cm</strong>
            </span>
          </div>
        ) : (
          <div className="selection-bar__depth selection-bar__depth--ok">
            <CheckCircle2 size={14} />
            <span>Depth fits ({formatCm(shelf.depth)} cm shelf)</span>
          </div>
        )}
      </div>

      <div className="selection-bar__actions">
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={onRotate}
          title="Toggle standing / lying flat (R)"
        >
          <RotateCw size={14} />
          <span>Rotate</span>
          <kbd>R</kbd>
        </button>

        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={onEdit}
          title="Edit book dimensions & color"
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
          title="Move back to unplaced inventory"
        >
          <CornerUpLeft size={14} />
          <span>Unplace</span>
        </button>

        <button
          type="button"
          className="btn btn--danger-ghost btn--sm"
          onClick={onDelete}
          title="Delete book from catalog"
        >
          <Trash2 size={14} />
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          title="Deselect (Esc)"
          aria-label="Close inspector"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
});
