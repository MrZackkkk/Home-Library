import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Layers,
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
  PlacedBookRect,
  Shelf,
  ShelfStats,
} from '../types';

interface ReadOnlyShelfCardProps {
  shelf: Shelf;
  placedBooks: PlacedBookRect[];
  stats: ShelfStats;
  pxPerCm: number;
  highlightedBookId: string | null;
  activeBookId: string | null;
  /** When non-null, books NOT in this set are visually dimmed to highlight search/filter matches */
  matchedBookIds: Set<string> | null;
  onTapBook: (bookId: string) => void;
  cardRef?: (el: HTMLElement | null) => void;
  bookRef?: (bookId: string, el: HTMLButtonElement | null) => void;
}

const FRAME_THICKNESS = 10;
const FRAME_OFFSET = FRAME_THICKNESS + 1;

export const ReadOnlyShelfCard: React.FC<ReadOnlyShelfCardProps> = ({
  shelf,
  placedBooks,
  stats,
  pxPerCm,
  highlightedBookId,
  activeBookId,
  matchedBookIds,
  onTapBook,
  cardRef,
  bookRef,
}) => {
  const { totalWidth, maxHeight } = getShelfBounds(shelf);
  const cutout = getCutoutRect(shelf);

  const widthPx = totalWidth * pxPerCm;
  const heightPx = maxHeight * pxPerCm;

  const maxXTick = Math.floor(totalWidth);
  const xTicks = Array.from({ length: maxXTick + 1 }, (_, i) => i);

  const maxYTick = Math.floor(maxHeight);
  const yTicks = Array.from({ length: maxYTick + 1 }, (_, i) => i);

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

  const matchCountOnShelf = matchedBookIds
    ? placedBooks.filter((r) => matchedBookIds.has(r.book.id)).length
    : null;

  return (
    <section
      ref={cardRef}
      className="shelf-card shelf-card--readonly"
      data-shelf-id={shelf.id}
    >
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

        <div className="reader-shelf-count mono">
          {matchCountOnShelf !== null ? (
            <span>
              {matchCountOnShelf}/{stats.bookCount} match
            </span>
          ) : (
            <span>
              {stats.bookCount} {stats.bookCount === 1 ? 'book' : 'books'}
            </span>
          )}
        </div>
      </div>

      {/* Smooth horizontal scroll container for real-scale shelf */}
      <div className="shelf-stage-scroll shelf-stage-scroll--touch">
        <div className="shelf-stage shelf-stage--reader">
          {shelf.type === 'l-shape' && zoneSplitX !== null && lowWidth !== null && (
            <div
              className="shelf-top-zones"
              style={{
                width: `${widthPx}px`,
                marginLeft: `${34 + FRAME_OFFSET}px`,
              }}
            >
              {shelf.tallSide === 'left' ? (
                <>
                  <div
                    className="zone-span zone-span--tall"
                    style={{ width: `${shelf.tallWidth * pxPerCm}px` }}
                  >
                    <span className="mono">Tall {formatCm(shelf.tallWidth)}</span>
                  </div>
                  <div
                    className="zone-span zone-span--low"
                    style={{ width: `${lowWidth * pxPerCm}px` }}
                  >
                    <span className="mono">Low {formatCm(lowWidth)}</span>
                  </div>
                </>
              ) : (
                <>
                  <div
                    className="zone-span zone-span--low"
                    style={{ width: `${lowWidth * pxPerCm}px` }}
                  >
                    <span className="mono">Low {formatCm(lowWidth)}</span>
                  </div>
                  <div
                    className="zone-span zone-span--tall"
                    style={{ width: `${shelf.tallWidth * pxPerCm}px` }}
                  >
                    <span className="mono">Tall {formatCm(shelf.tallWidth)}</span>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="shelf-stage__row">
            {/* Compact Left Vertical Ruler */}
            <div
              className="ruler-vertical ruler-vertical--left ruler-vertical--compact"
              style={{
                height: `${heightPx}px`,
                marginTop: `${FRAME_OFFSET}px`,
              }}
            >
              {yTicks.map((cm) => {
                const isMajor = cm % 10 === 0;
                const isMid = cm % 5 === 0 && !isMajor;
                const nearTop = maxHeight - cm < 2.2;
                const nearLeftStep =
                  shelf.type === 'l-shape' &&
                  shelf.tallSide === 'right' &&
                  Math.abs(shelf.lowHeight - cm) < 2.2;
                const showLabel =
                  !nearTop &&
                  !nearLeftStep &&
                  (isMajor || (pxPerCm >= 16 && isMid));
                return (
                  <div
                    key={cm}
                    className={`ruler-tick-y ${
                      isMajor ? 'major' : isMid ? 'mid' : 'minor'
                    }`}
                    style={{ bottom: `${cm * pxPerCm}px` }}
                  >
                    {showLabel && (
                      <span className="ruler-label-y mono">{cm}</span>
                    )}
                  </div>
                );
              })}
              <div
                className="ruler-tick-y endpoint"
                style={{ bottom: `${heightPx}px` }}
              >
                <span className="ruler-label-y ruler-label-y--end mono">
                  {formatCm(maxHeight)}
                </span>
              </div>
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

            {/* Warm Wood Frame + Read-Only Interior */}
            <div
              className="shelf-wood-frame"
              style={{ padding: `${FRAME_THICKNESS}px` }}
            >
              <div
                className="shelf-interior"
                style={{
                  width: `${widthPx}px`,
                  height: `${heightPx}px`,
                  backgroundSize: `${pxPerCm}px ${pxPerCm}px, ${pxPerCm}px ${pxPerCm}px, ${pxPerCm * 5}px ${pxPerCm * 5}px, ${pxPerCm * 5}px ${pxPerCm * 5}px`,
                }}
              >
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
                  >
                    {cutout.w * pxPerCm >= 86 && (
                      <div className="l-cutout__label">
                        <span className="l-cutout__tag">BLOCKED</span>
                        <span className="l-cutout__dims mono">
                          {formatCm(cutout.w)} × {formatCm(cutout.h)}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {placedBooks.map((rect) => {
                  const { book, placement } = rect;
                  const isHighlighted = highlightedBookId === book.id;
                  const isActive = activeBookId === book.id;
                  const isDimmed = matchedBookIds !== null && !matchedBookIds.has(book.id);
                  const overhang = getBookDepthOverhang(book, shelf);
                  const textColor = getContrastTextColor(book.color);
                  const bookWidthPx = rect.w * pxPerCm;
                  const bookHeightPx = rect.h * pxPerCm;
                  const isHorizontal = placement.orientation === 'horizontal';

                  const spineThicknessPx = isHorizontal ? bookHeightPx : bookWidthPx;
                  const fontSize = Math.max(
                    8.5,
                    Math.min(12.5, Math.floor(spineThicknessPx * 0.42))
                  );
                  const showText = spineThicknessPx >= 10;

                  const isLoaned = Boolean(book.loaned_to);
                  const isReading = book.reading_status === 'reading';

                  return (
                    <button
                      key={book.id}
                      type="button"
                      ref={(el) => bookRef?.(book.id, el)}
                      className={`placed-book placed-book--readonly ${
                        isHorizontal ? 'placed-book--horizontal' : 'placed-book--vertical'
                      } ${isActive ? 'placed-book--selected' : ''} ${
                        isHighlighted ? 'placed-book--located' : ''
                      } ${isDimmed ? 'placed-book--dimmed' : ''} ${
                        overhang > 0 ? 'placed-book--overhang' : ''
                      }`}
                      style={{
                        left: `${rect.x * pxPerCm}px`,
                        bottom: `${rect.y * pxPerCm}px`,
                        width: `${bookWidthPx}px`,
                        height: `${bookHeightPx}px`,
                        backgroundColor: book.color,
                        color: textColor,
                      }}
                      onClick={() => onTapBook(book.id)}
                      aria-label={`${book.title} — tap for details`}
                      title={`${book.title} (${formatCm(book.height)} × ${formatCm(book.width)} × ${formatCm(book.depth)} cm)`}
                    >
                      <div className="placed-book__sheen" />

                      {showText && (
                        <span
                          className="placed-book__title"
                          style={{ fontSize: `${fontSize}px` }}
                        >
                          {book.title}
                        </span>
                      )}

                      {/* Subtle status pips for reading / loaned */}
                      {(isReading || isLoaned) && (
                        <span
                          className={`placed-book__status-dot ${
                            isLoaned
                              ? 'placed-book__status-dot--loaned'
                              : 'placed-book__status-dot--reading'
                          }`}
                          title={isLoaned ? `Loaned to ${book.loaned_to}` : 'Currently reading'}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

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
                    {formatCm(shelf.lowHeight)}
                  </span>
                </div>
              </div>
            )}
          </div>

          <div
            className="ruler-horizontal"
            style={{
              width: `${widthPx}px`,
              marginLeft: `${34 + FRAME_OFFSET}px`,
            }}
          >
            {xTicks.map((cm) => {
              const isMajor = cm % 10 === 0;
              const isMid = cm % 5 === 0 && !isMajor;
              const nearEnd = totalWidth - cm < 2.8;
              const nearSplit =
                zoneSplitX !== null && Math.abs(zoneSplitX - cm) < 2.6;
              const showLabel =
                !nearEnd &&
                !nearSplit &&
                (isMajor || (pxPerCm >= 16 && isMid));
              return (
                <div
                  key={cm}
                  className={`ruler-tick-x ${
                    isMajor ? 'major' : isMid ? 'mid' : 'minor'
                  }`}
                  style={{ left: `${cm * pxPerCm}px` }}
                >
                  {showLabel && (
                    <span className="ruler-label-x mono">{cm}</span>
                  )}
                </div>
              );
            })}
            <div
              className="ruler-tick-x endpoint"
              style={{ left: `${widthPx}px` }}
            >
              <span className="ruler-label-x ruler-label-x--end mono">
                {formatCm(totalWidth)} cm
              </span>
            </div>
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

      {/* Compact Read-Only Shelf Metrics */}
      <div className="shelf-stats shelf-stats--compact">
        <div className="shelf-stats__metrics">
          <div className="stat-chip">
            <Ruler size={11} />
            <span className="stat-chip__label">Free floor</span>
            <span className="stat-chip__value mono">
              {formatCm(stats.freeFloorWidthCm)} cm
            </span>
          </div>

          {shelf.type === 'rect' ? (
            <div className="stat-chip">
              <Layers size={11} />
              <span className="stat-chip__label">Clearance</span>
              <span className="stat-chip__value mono">
                {formatCm(stats.verticalClearanceCm ?? shelf.height)} cm
              </span>
            </div>
          ) : (
            <>
              <div className="stat-chip">
                <Layers size={11} />
                <span className="stat-chip__label">Tall clr</span>
                <span className="stat-chip__value mono">
                  {formatCm(stats.tallZoneClearanceCm ?? shelf.tallHeight)} cm
                </span>
              </div>
              <div className="stat-chip">
                <Layers size={11} />
                <span className="stat-chip__label">Low clr</span>
                <span className="stat-chip__value mono">
                  {formatCm(stats.lowZoneClearanceCm ?? shelf.lowHeight)} cm
                </span>
              </div>
            </>
          )}

          {stats.overhangCount > 0 ? (
            <div className="stat-chip stat-chip--warning">
              <AlertTriangle size={11} />
              <span>{stats.overhangCount} overhang</span>
            </div>
          ) : (
            stats.bookCount > 0 && (
              <div className="stat-chip stat-chip--ok">
                <CheckCircle2 size={11} />
                <span>Depth OK</span>
              </div>
            )
          )}
        </div>
      </div>
    </section>
  );
};
