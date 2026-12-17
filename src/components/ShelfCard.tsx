import React, { useCallback, useMemo } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CornerUpLeft,
  Layers,
  Maximize2,
  Ruler,
} from 'lucide-react';
import { getContrastTextColor } from '../engine/defaults';
import {
  formatCm,
  getBookDepthOverhang,
  getCutoutRect,
  getShelfBounds,
} from '../engine/physics';
import type {
  Book,
  PlacedBookRect,
  Placement,
  Shelf,
  ShelfStats,
  SnapResult,
} from '../types';
import type { TooltipInfo } from './BookTooltip';

export interface ShelfCardProps {
  shelf: Shelf;
  placedBooks: PlacedBookRect[];
  stats: ShelfStats;
  pxPerCm: number;
  selectedBookId: string | null;
  draggingBookId: string | null;
  ghost: (SnapResult & { book: Book; orientation: 'vertical' | 'horizontal' }) | null;
  isDropHover: boolean;
  onRegisterInterior: (shelfId: string, el: HTMLDivElement | null) => void;
  onBookPointerDown: (
    e: React.PointerEvent,
    book: Book,
    placement: Placement
  ) => void;
  onBookDoubleClick: (book: Book, placement: Placement) => void;
  onBookKeyDown?: (e: React.KeyboardEvent<HTMLButtonElement>, book: Book, placement: Placement) => void;
  onSelectBook: (bookId: string | null) => void;
  onReturnAllToInventory: (shelfId: string) => void;
  onHoverBookStart: (info: TooltipInfo) => void;
  onHoverBookMove: (clientX: number, clientY: number) => void;
  onHoverBookEnd: () => void;
}

const FRAME_THICKNESS = 12;
const FRAME_OFFSET = FRAME_THICKNESS + 1; // 12px padding + 1px border

export const ShelfCard: React.FC<ShelfCardProps> = React.memo(({
  shelf,
  placedBooks,
  stats,
  pxPerCm,
  selectedBookId,
  draggingBookId,
  ghost,
  isDropHover,
  onRegisterInterior,
  onBookPointerDown,
  onBookDoubleClick,
  onBookKeyDown,
  onSelectBook,
  onReturnAllToInventory,
  onHoverBookStart,
  onHoverBookMove,
  onHoverBookEnd,
}) => {
  const { totalWidth, maxHeight } = getShelfBounds(shelf);
  const cutout = getCutoutRect(shelf);

  const widthPx = totalWidth * pxPerCm;
  const heightPx = maxHeight * pxPerCm;

  // Zone guide position for L-shaped niches
  const zoneSplitX =
    shelf.type === 'l-shape'
      ? shelf.tallSide === 'left'
        ? shelf.tallWidth
        : +(shelf.totalWidth - shelf.tallWidth).toFixed(2)
      : null;

  const lowWidth =
    shelf.type === 'l-shape'
      ? +(shelf.totalWidth - shelf.tallWidth).toFixed(1)
      : null;

  const yLabelStep = pxPerCm >= 18 ? 5 : 10;
  const yLabels = useMemo(() => {
    const labels: number[] = [];
    const maxYTick = Math.floor(maxHeight);
    for (let cm = 0; cm <= maxYTick; cm += yLabelStep) {
      const nearTop = maxHeight - cm < 2.0;
      const nearLeftStep =
        shelf.type === 'l-shape' &&
        shelf.tallSide === 'right' &&
        Math.abs(shelf.lowHeight - cm) < 2.0;
      if (!nearTop && !nearLeftStep) {
        labels.push(cm);
      }
    }
    return labels;
  }, [maxHeight, shelf, yLabelStep]);

  const xLabelStep = pxPerCm >= 18 ? 5 : 10;
  const xLabels = useMemo(() => {
    const labels: number[] = [];
    const maxXTick = Math.floor(totalWidth);
    for (let cm = 0; cm <= maxXTick; cm += xLabelStep) {
      const nearEnd = totalWidth - cm < 2.6;
      const nearSplit = zoneSplitX !== null && Math.abs(zoneSplitX - cm) < 2.4;
      if (!nearEnd && !nearSplit) {
        labels.push(cm);
      }
    }
    return labels;
  }, [totalWidth, xLabelStep, zoneSplitX]);

  const rulerVars = useMemo(
    () =>
      ({
        '--ruler-minor': `${pxPerCm}px`,
        '--ruler-mid': `${pxPerCm * 5}px`,
        '--ruler-major': `${pxPerCm * 10}px`,
      }) as React.CSSProperties,
    [pxPerCm]
  );

  const handleInteriorRef = useCallback(
    (el: HTMLDivElement | null) => {
      onRegisterInterior(shelf.id, el);
    },
    [onRegisterInterior, shelf.id]
  );

  return (
    <section
      className={`shelf-card ${isDropHover ? 'shelf-card--drop-active' : ''}`}
      data-shelf-id={shelf.id}
    >
      {/* Shelf Header */}
      <div className="shelf-card__header">
        <div className="shelf-card__title-group">
          <h2 className="shelf-card__title">{shelf.name}</h2>
          {shelf.subtitle && (
            <span className="shelf-card__badge">{shelf.subtitle}</span>
          )}
          <span className="shelf-card__dims mono">
            {shelf.type === 'rect'
              ? `${formatCm(shelf.width)} × ${formatCm(shelf.height)} cm · D ${formatCm(shelf.depth)} cm`
              : `${formatCm(shelf.totalWidth)} cm W · ${formatCm(shelf.tallHeight)}/${formatCm(shelf.lowHeight)} cm H · D ${formatCm(shelf.depth)} cm`}
          </span>
        </div>

        <button
          type="button"
          className="btn btn--ghost btn--sm"
          disabled={stats.bookCount === 0}
          onClick={() => onReturnAllToInventory(shelf.id)}
          title="Move all books from this shelf back to Unplaced Inventory"
        >
          <CornerUpLeft size={13} />
          <span>Return All to Inventory</span>
        </button>
      </div>

      {/* Real-World cm Scale Stage with Outer Rulers */}
      <div className="shelf-stage-scroll">
        <div className="shelf-stage">
          {/* Top Zone Dimension Bar for L-Shaped Niches */}
          {shelf.type === 'l-shape' && zoneSplitX !== null && lowWidth !== null && (
            <div
              className="shelf-top-zones"
              style={{
                width: `${widthPx}px`,
                marginLeft: `${40 + FRAME_OFFSET}px`,
              }}
            >
              {shelf.tallSide === 'left' ? (
                <>
                  <div
                    className="zone-span zone-span--tall"
                    style={{ width: `${shelf.tallWidth * pxPerCm}px` }}
                  >
                    <span className="mono">Tall {formatCm(shelf.tallWidth)} cm</span>
                  </div>
                  <div
                    className="zone-span zone-span--low"
                    style={{ width: `${lowWidth * pxPerCm}px` }}
                  >
                    <span className="mono">Low {formatCm(lowWidth)} cm</span>
                  </div>
                </>
              ) : (
                <>
                  <div
                    className="zone-span zone-span--low"
                    style={{ width: `${lowWidth * pxPerCm}px` }}
                  >
                    <span className="mono">Low {formatCm(lowWidth)} cm</span>
                  </div>
                  <div
                    className="zone-span zone-span--tall"
                    style={{ width: `${shelf.tallWidth * pxPerCm}px` }}
                  >
                    <span className="mono">Tall {formatCm(shelf.tallWidth)} cm</span>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="shelf-stage__row">
            {/* Left Vertical Centimeter Ruler (CSS repeating-linear-gradient ticks) */}
            <div
              className="ruler-vertical ruler-vertical--left"
              style={{
                ...rulerVars,
                height: `${heightPx}px`,
                marginTop: `${FRAME_OFFSET}px`,
              }}
            >
              <div className="ruler-vertical__ticks" aria-hidden="true" />
              {yLabels.map((cm) => (
                <span
                  key={cm}
                  className="ruler-label-y ruler-label-y--abs mono"
                  style={{ bottom: `${cm * pxPerCm}px` }}
                >
                  {cm}
                </span>
              ))}
              {/* Exact top endpoint marker */}
              <div
                className="ruler-tick-y endpoint"
                style={{ bottom: `${heightPx}px` }}
              >
                <span className="ruler-label-y ruler-label-y--end mono">
                  {formatCm(maxHeight)}
                </span>
              </div>
              {/* Low ceiling marker on left edge if tallSide === 'right' */}
              {shelf.type === 'l-shape' && shelf.tallSide === 'right' && (
                <div
                  className="ruler-tick-y step-marker"
                  style={{ bottom: `${shelf.lowHeight * pxPerCm}px` }}
                >
                  <span className="ruler-label-y ruler-label-y--step mono">
                    {formatCm(shelf.lowHeight)}
                  </span>
                </div>
              )}
            </div>

            {/* Warm Wood Cabinet Frame + Exact-Scale Interior */}
            <div
              className="shelf-wood-frame"
              style={{
                padding: `${FRAME_THICKNESS}px`,
              }}
            >
              <div
                ref={handleInteriorRef}
                className="shelf-interior"
                style={{
                  width: `${widthPx}px`,
                  height: `${heightPx}px`,
                  backgroundSize: `${pxPerCm}px ${pxPerCm}px, ${pxPerCm}px ${pxPerCm}px, ${pxPerCm * 5}px ${pxPerCm * 5}px, ${pxPerCm * 5}px ${pxPerCm * 5}px`,
                }}
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    onSelectBook(null);
                  }
                }}
              >
                {/* Subtle open-cavity zone transition line for L-shaped niches */}
                {shelf.type === 'l-shape' && zoneSplitX !== null && (
                  <div
                    className="l-zone-divider"
                    style={{
                      left: `${zoneSplitX * pxPerCm}px`,
                      bottom: 0,
                      height: `${shelf.lowHeight * pxPerCm}px`,
                    }}
                  />
                )}

                {/* Blocked Cutout Region for L-Shaped Niches */}
                {cutout && (
                  <div
                    className={`l-cutout ${
                      shelf.type === 'l-shape' && shelf.tallSide === 'left'
                        ? 'l-cutout--right'
                        : 'l-cutout--left'
                    }`}
                    style={{
                      left: `${cutout.x * pxPerCm}px`,
                      bottom: `${cutout.y * pxPerCm}px`,
                      width: `${cutout.w * pxPerCm}px`,
                      height: `${cutout.h * pxPerCm}px`,
                    }}
                    title={`Solid cabinet structure — blocked (${formatCm(cutout.w)} × ${formatCm(cutout.h)} cm)`}
                  >
                    <div className="l-cutout__label">
                      <span className="l-cutout__tag">BLOCKED</span>
                      <span className="l-cutout__dims mono">
                        {formatCm(cutout.w)} × {formatCm(cutout.h)} cm
                      </span>
                    </div>
                  </div>
                )}

                {/* Placed Books */}
                {placedBooks.map((rect) => {
                  const { book, placement } = rect;
                  const isSelected = selectedBookId === book.id;
                  const isBeingDragged = draggingBookId === book.id;
                  const overhang = getBookDepthOverhang(book, shelf);
                  const textColor = getContrastTextColor(book.color);
                  const bookWidthPx = rect.w * pxPerCm;
                  const bookHeightPx = rect.h * pxPerCm;
                  const isHorizontal = placement.orientation === 'horizontal';

                  // Adaptive font sizing so thin spines still stay crisp and legible
                  const spineThicknessPx = isHorizontal ? bookHeightPx : bookWidthPx;
                  const fontSize = Math.max(
                    9,
                    Math.min(13, Math.floor(spineThicknessPx * 0.42))
                  );
                  const showText = spineThicknessPx >= 11;

                  return (
                    <button
                      key={book.id}
                      type="button"
                      className={`placed-book ${
                        isHorizontal ? 'placed-book--horizontal' : 'placed-book--vertical'
                      } ${isSelected ? 'placed-book--selected' : ''} ${
                        isBeingDragged ? 'placed-book--dragging' : ''
                      } ${overhang > 0 ? 'placed-book--overhang' : ''}`}
                      style={{
                        left: `${rect.x * pxPerCm}px`,
                        bottom: `${rect.y * pxPerCm}px`,
                        width: `${bookWidthPx}px`,
                        height: `${bookHeightPx}px`,
                        backgroundColor: book.color,
                        color: textColor,
                      }}
                      aria-label={`${book.title}, ${
                        isHorizontal ? 'lying flat' : 'standing'
                      }, at X ${formatCm(placement.x)} cm, Y ${formatCm(
                        placement.y
                      )} cm. Use Arrow keys to move, R to rotate, Backspace to unplace, Delete to delete.`}
                      aria-pressed={isSelected}
                      onFocus={() => onSelectBook(book.id)}
                      onPointerDown={(e) => onBookPointerDown(e, book, placement)}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        onBookDoubleClick(book, placement);
                      }}
                      onKeyDown={(e) => onBookKeyDown?.(e, book, placement)}
                      onMouseEnter={(e) =>
                        onHoverBookStart({
                          book,
                          placement,
                          shelf,
                          clientX: e.clientX,
                          clientY: e.clientY,
                        })
                      }
                      onMouseMove={(e) => onHoverBookMove(e.clientX, e.clientY)}
                      onMouseLeave={onHoverBookEnd}
                    >
                      {/* Subtle bookbinding edge sheen */}
                      <div className="placed-book__sheen" />

                      {/* Rotated / Horizontal Spine Title */}
                      {showText && (
                        <span
                          className="placed-book__title"
                          style={{ fontSize: `${fontSize}px` }}
                        >
                          {book.title}
                        </span>
                      )}

                      {/* Subtle Depth Overhang Warning Indicator */}
                      {overhang > 0 && (
                        <div
                          className="placed-book__overhang-badge"
                          title={`Depth overhang: +${formatCm(overhang)} cm`}
                        >
                          {spineThicknessPx >= 24 ? (
                            <span className="mono">+{formatCm(overhang)}</span>
                          ) : (
                            <AlertTriangle size={10} />
                          )}
                        </div>
                      )}
                    </button>
                  );
                })}

                {/* Snap Guide Lines while dragging (GPU-composited translate3d) */}
                {ghost && ghost.valid && ghost.guideX !== undefined && (
                  <div
                    className="snap-guide-x"
                    style={{
                      transform: `translate3d(${ghost.guideX * pxPerCm}px, 0, 0)`,
                    }}
                  />
                )}
                {ghost && ghost.valid && ghost.guideY !== undefined && ghost.guideY > 0 && (
                  <div
                    className="snap-guide-y"
                    style={{
                      transform: `translate3d(0, ${-ghost.guideY * pxPerCm}px, 0)`,
                    }}
                  />
                )}

                {/* Live Drag Ghost Preview (GPU-composited translate3d) */}
                {ghost && (
                  <div
                    className={`drag-ghost ${
                      ghost.valid ? 'drag-ghost--valid' : 'drag-ghost--invalid'
                    }`}
                    style={{
                      width: `${ghost.w * pxPerCm}px`,
                      height: `${ghost.h * pxPerCm}px`,
                      transform: `translate3d(${ghost.x * pxPerCm}px, ${-ghost.y * pxPerCm}px, 0)`,
                    }}
                  >
                    <div
                      className={`drag-ghost__pill ${
                        ghost.valid ? 'valid' : 'invalid'
                      }`}
                    >
                      {ghost.valid ? (
                        <span className="mono">
                          X {formatCm(ghost.x)} · Y {formatCm(ghost.y)} cm
                        </span>
                      ) : (
                        <span>{ghost.reason ?? 'Blocked'}</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right Vertical Step Marker for Niche A (Tall Left -> Low Right) */}
            {shelf.type === 'l-shape' && shelf.tallSide === 'left' && (
              <div
                className="ruler-vertical ruler-vertical--right"
                style={{
                  height: `${heightPx}px`,
                  marginTop: `${FRAME_OFFSET}px`,
                }}
              >
                <div
                  className="ruler-tick-y-right step-marker"
                  style={{ bottom: `${shelf.lowHeight * pxPerCm}px` }}
                >
                  <span className="ruler-label-y-right mono">
                    {formatCm(shelf.lowHeight)} cm
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Bottom Horizontal Centimeter Ruler (CSS repeating-linear-gradient ticks) */}
          <div
            className="ruler-horizontal"
            style={{
              ...rulerVars,
              width: `${widthPx}px`,
              marginLeft: `${40 + FRAME_OFFSET}px`,
            }}
          >
            <div className="ruler-horizontal__ticks" aria-hidden="true" />
            {xLabels.map((cm) => (
              <span
                key={cm}
                className="ruler-label-x mono"
                style={{ left: `${cm * pxPerCm}px` }}
              >
                {cm}
              </span>
            ))}
            {/* Exact total width endpoint marker */}
            <div
              className="ruler-tick-x endpoint"
              style={{ left: `${widthPx}px` }}
            >
              <span className="ruler-label-x ruler-label-x--end mono">
                {formatCm(totalWidth)} cm
              </span>
            </div>
            {/* Zone split tick on horizontal ruler for L-shape */}
            {zoneSplitX !== null && (
              <div
                className="ruler-tick-x step-marker"
                style={{ left: `${zoneSplitX * pxPerCm}px` }}
              >
                <span className="ruler-label-x ruler-label-x--step mono">
                  {formatCm(zoneSplitX)}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Real-Time Free Space Analytics Bar */}
      <div className="shelf-stats">
        <div className="shelf-stats__area">
          <div className="shelf-stats__area-top">
            <span className="shelf-stats__label">
              <Maximize2 size={12} /> Area
            </span>
            <span className="mono shelf-stats__val">
              {formatCm(stats.occupiedAreaCm2)} / {formatCm(stats.usableAreaCm2)} cm² (
              <strong>{formatCm(stats.occupiedPercent)}%</strong>)
            </span>
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${Math.min(100, stats.occupiedPercent)}%` }}
            />
          </div>
        </div>

        <div className="shelf-stats__metrics">
          <div className="stat-chip" title="Remaining free width on the shelf floor">
            <Ruler size={12} />
            <span className="stat-chip__label">Free floor</span>
            <span className="stat-chip__value mono">
              {formatCm(stats.freeFloorWidthCm)} cm
            </span>
          </div>

          {shelf.type === 'rect' ? (
            <div
              className="stat-chip"
              title="Remaining vertical clearance above tallest book/stack"
            >
              <Layers size={12} />
              <span className="stat-chip__label">Clearance</span>
              <span className="stat-chip__value mono">
                {formatCm(stats.verticalClearanceCm ?? shelf.height)} cm
              </span>
            </div>
          ) : (
            <>
              <div
                className="stat-chip"
                title="Remaining vertical clearance above tallest book/stack in Tall Zone"
              >
                <Layers size={12} />
                <span className="stat-chip__label">Tall clr</span>
                <span className="stat-chip__value mono">
                  {formatCm(stats.tallZoneClearanceCm ?? shelf.tallHeight)} cm
                </span>
              </div>
              <div
                className="stat-chip"
                title="Remaining vertical clearance above tallest book/stack in Low Zone"
              >
                <Layers size={12} />
                <span className="stat-chip__label">Low clr</span>
                <span className="stat-chip__value mono">
                  {formatCm(stats.lowZoneClearanceCm ?? shelf.lowHeight)} cm
                </span>
              </div>
            </>
          )}

          <div className="stat-chip stat-chip--books">
            <span className="stat-chip__value mono">{stats.bookCount}</span>
            <span className="stat-chip__label">
              {stats.bookCount === 1 ? 'book' : 'books'}
            </span>
          </div>

          {stats.overhangCount > 0 ? (
            <div
              className="stat-chip stat-chip--warning"
              title={stats.overhangBooks
                .map((o) => `${o.book.title}: +${formatCm(o.overhangCm)} cm`)
                .join('\n')}
            >
              <AlertTriangle size={12} />
              <span>
                {stats.overhangCount} depth{' '}
                {stats.overhangCount === 1 ? 'warning' : 'warnings'}
              </span>
            </div>
          ) : (
            stats.bookCount > 0 && (
              <div className="stat-chip stat-chip--ok">
                <CheckCircle2 size={12} />
                <span>Depth OK</span>
              </div>
            )
          )}
        </div>
      </div>
    </section>
  );
});
