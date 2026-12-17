import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { AlertTriangle, CheckCircle2, RotateCcw } from 'lucide-react';
import { formatCm, getBookDepthOverhang } from '../engine/physics';
import type { Book, Orientation, Placement, Shelf } from '../types';

export interface TooltipInfo {
  book: Book;
  placement?: Placement;
  shelf?: Shelf;
  clientX: number;
  clientY: number;
}

export interface BookTooltipHandle {
  show: (info: TooltipInfo) => void;
  move: (clientX: number, clientY: number) => void;
  clear: () => void;
}

interface TooltipContent {
  book: Book;
  placement?: Placement;
  shelf?: Shelf;
}

function computeTooltipCoords(clientX: number, clientY: number): { left: number; top: number } {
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
  return { left, top };
}

export const BookTooltip = React.memo(
  forwardRef<BookTooltipHandle>(function BookTooltip(_props, ref) {
    const [content, setContent] = useState<TooltipContent | null>(null);
    const elRef = useRef<HTMLDivElement | null>(null);
    const coordsRef = useRef<{ x: number; y: number }>({ x: -9999, y: -9999 });
    const rafIdRef = useRef<number | null>(null);

    const applyTransformNow = useCallback(() => {
      rafIdRef.current = null;
      const el = elRef.current;
      if (!el) return;
      const { left, top } = computeTooltipCoords(coordsRef.current.x, coordsRef.current.y);
      el.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    }, []);

    const schedulePositionUpdate = useCallback(() => {
      if (rafIdRef.current !== null) return;
      rafIdRef.current = window.requestAnimationFrame(applyTransformNow);
    }, [applyTransformNow]);

    useEffect(() => {
      if (content) {
        applyTransformNow();
      }
    }, [content, applyTransformNow]);

    useEffect(() => {
      return () => {
        if (rafIdRef.current !== null) {
          window.cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
      };
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        show(info: TooltipInfo) {
          coordsRef.current = { x: info.clientX, y: info.clientY };
          setContent((prev) => {
            if (
              prev &&
              prev.book === info.book &&
              prev.placement === info.placement &&
              prev.shelf === info.shelf
            ) {
              return prev;
            }
            return {
              book: info.book,
              placement: info.placement,
              shelf: info.shelf,
            };
          });
          schedulePositionUpdate();
        },
        move(clientX: number, clientY: number) {
          coordsRef.current = { x: clientX, y: clientY };
          schedulePositionUpdate();
        },
        clear() {
          if (rafIdRef.current !== null) {
            window.cancelAnimationFrame(rafIdRef.current);
            rafIdRef.current = null;
          }
          setContent((prev) => (prev === null ? prev : null));
        },
      }),
      [schedulePositionUpdate]
    );

    if (!content) return null;

    const { book, placement, shelf } = content;
    const orientation: Orientation = placement?.orientation ?? 'vertical';
    const overhang = shelf ? getBookDepthOverhang(book, shelf) : 0;
    const spareDepth = shelf ? Math.max(0, +(shelf.depth - book.depth).toFixed(1)) : null;
    const { left, top } = computeTooltipCoords(coordsRef.current.x, coordsRef.current.y);

    return (
      <div
        ref={elRef}
        className="book-tooltip"
        style={{
          transform: `translate3d(${left}px, ${top}px, 0)`,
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
                  Overhang: <strong>+{formatCm(overhang)} cm</strong> (shelf{' '}
                  {formatCm(shelf.depth)} cm)
                </span>
              </>
            ) : (
              <>
                <CheckCircle2 size={13} />
                <span>Fits depth ({formatCm(spareDepth ?? 0)} cm spare)</span>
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
  })
);
