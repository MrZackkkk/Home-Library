import React from 'react';
import { AlertTriangle, CheckCircle2, RotateCcw } from 'lucide-react';
import { getBookDepthOverhang, formatCm } from '../engine/physics';
import type { Book, Orientation, Placement, Shelf } from '../types';

export interface TooltipInfo {
  book: Book;
  placement?: Placement;
  shelf?: Shelf;
  clientX: number;
  clientY: number;
}

interface BookTooltipProps {
  info: TooltipInfo | null;
}

export const BookTooltip: React.FC<BookTooltipProps> = ({ info }) => {
  if (!info) return null;

  const { book, placement, shelf, clientX, clientY } = info;
  const orientation: Orientation = placement?.orientation ?? 'vertical';
  const overhang = shelf ? getBookDepthOverhang(book, shelf) : 0;
  const spareDepth = shelf ? Math.max(0, +(shelf.depth - book.depth).toFixed(1)) : null;

  // Keep tooltip comfortably inside viewport
  const offsetX = 16;
  const offsetY = 16;
  const maxWidth = 260;
  const approxHeight = 148;
  const left =
    typeof window !== 'undefined' && clientX + offsetX + maxWidth > window.innerWidth - 12
      ? Math.max(12, clientX - maxWidth - 12)
      : clientX + offsetX;
  const top =
    typeof window !== 'undefined' && clientY + offsetY + approxHeight > window.innerHeight - 12
      ? Math.max(12, clientY - approxHeight - 12)
      : clientY + offsetY;

  return (
    <div
      className="book-tooltip"
      style={{
        left: `${left}px`,
        top: `${top}px`,
      }}
      role="tooltip"
    >
      <div className="tooltip-header">
        <span className="tooltip-swatch" style={{ backgroundColor: book.color }} />
        <span className="tooltip-title">{book.title}</span>
      </div>

      <div className="tooltip-grid">
        <span className="tooltip-label">Dimensions</span>
        <span className="tooltip-val mono">
          {formatCm(book.height)} × {formatCm(book.width)} × {formatCm(book.depth)} cm
        </span>

        <span className="tooltip-label">H · Spine · D</span>
        <span className="tooltip-sub">
          {orientation === 'vertical' ? 'Standing (Vertical)' : 'Lying Flat (Horizontal)'}
        </span>

        {placement && (
          <>
            <span className="tooltip-label">Position</span>
            <span className="tooltip-val mono">
              X {formatCm(placement.x)} cm · Y {formatCm(placement.y)} cm
            </span>
          </>
        )}
      </div>

      {shelf && (
        <div className={`tooltip-depth ${overhang > 0 ? 'overhang' : 'ok'}`}>
          {overhang > 0 ? (
            <>
              <AlertTriangle size={13} />
              <span>
                Overhang: <strong>+{formatCm(overhang)} cm</strong> (shelf {formatCm(shelf.depth)} cm)
              </span>
            </>
          ) : (
            <>
              <CheckCircle2 size={13} />
              <span>
                Fits depth ({formatCm(spareDepth ?? 0)} cm spare)
              </span>
            </>
          )}
        </div>
      )}

      {placement && (
        <div className="tooltip-hint">
          <RotateCcw size={11} />
          <span>Double-click or press R to rotate · Drag to move</span>
        </div>
      )}
    </div>
  );
};
