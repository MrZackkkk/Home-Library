import React, { useCallback, useEffect, useId, useMemo, useRef } from 'react';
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
import { getRenderedSpineColor } from '../engine/spineColor';
import type {
  Book,
  PlacedBookRect,
  Placement,
  Shelf,
  ShelfStats,
  SnapResult,
} from '../types';
import { StatusMarkerGlyph } from './StatusMarkerGlyph';

export interface ShelfCardProps {
  shelf: Shelf;
  placedBooks: PlacedBookRect[];
  stats: ShelfStats;
  pxPerCm: number;
  editMode: boolean;
  showMeasurements?: boolean;
  layoutSpan?: 'full' | 'half';
  selectedBookId: string | null;
  highlightedBookId?: string | null;
  matchedBookIds?: Set<string> | null;
  draggingBookId?: string | null;
  ghost?: (SnapResult & { book: Book; orientation: 'vertical' | 'horizontal' }) | null;
  isDropHover?: boolean;
  cardRef?: (el: HTMLElement | null) => void;
  bookRef?: (bookId: string, el: HTMLButtonElement | null) => void;
  onRegisterInterior?: (shelfId: string, el: HTMLDivElement | null) => void;
  onBookPointerDown?: (
    e: React.PointerEvent,
    book: Book,
    placement: Placement
  ) => void;
  onBookDoubleClick?: (book: Book, placement: Placement) => void;
  onBookKeyDown?: (
    e: React.KeyboardEvent<HTMLButtonElement>,
    book: Book,
    placement: Placement
  ) => void;
  onSelectBook: (bookId: string | null) => void;
  onOpenBookDetails?: (bookId: string) => void;
  onReturnAllToInventory?: (shelfId: string) => void;
}

export const SHELF_FRAME_THICKNESS = 10;
const FRAME_THICKNESS = SHELF_FRAME_THICKNESS;
const RULER_LEFT_WIDTH = 42;

function buildRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): string {
  const cr = Math.max(0, Math.min(r, w / 2, h / 2));
  return [
    `M ${x + cr} ${y}`,
    `H ${x + w - cr}`,
    `Q ${x + w} ${y} ${x + w} ${y + cr}`,
    `V ${y + h - cr}`,
    `Q ${x + w} ${y + h} ${x + w - cr} ${y + h}`,
    `H ${x + cr}`,
    `Q ${x} ${y + h} ${x} ${y + h - cr}`,
    `V ${y + cr}`,
    `Q ${x} ${y} ${x + cr} ${y}`,
    'Z',
  ].join(' ');
}

function buildLShapeOuterPath(
  outerW: number,
  outerH: number,
  stepX: number,
  cutoutH: number,
  tallSide: 'left' | 'right',
  r: number
): string {
  if (tallSide === 'left') {
    const cr = Math.min(r, stepX / 2, (outerW - stepX) / 2, cutoutH / 2, (outerH - cutoutH) / 2);
    return [
      `M ${cr} 0`,
      `H ${stepX - cr}`,
      `Q ${stepX} 0 ${stepX} ${cr}`,
      `V ${cutoutH}`,
      `H ${outerW - cr}`,
      `Q ${outerW} ${cutoutH} ${outerW} ${cutoutH + cr}`,
      `V ${outerH - cr}`,
      `Q ${outerW} ${outerH} ${outerW - cr} ${outerH}`,
      `H ${cr}`,
      `Q 0 ${outerH} 0 ${outerH - cr}`,
      `V ${cr}`,
      `Q 0 0 ${cr} 0`,
      'Z',
    ].join(' ');
  }

  const cr = Math.min(r, stepX / 2, (outerW - stepX) / 2, cutoutH / 2, (outerH - cutoutH) / 2);
  return [
    `M ${cr} ${cutoutH}`,
    `H ${stepX}`,
    `V ${cr}`,
    `Q ${stepX} 0 ${stepX + cr} 0`,
    `H ${outerW - cr}`,
    `Q ${outerW} 0 ${outerW} ${cr}`,
    `V ${outerH - cr}`,
    `Q ${outerW} ${outerH} ${outerW - cr} ${outerH}`,
    `H ${cr}`,
    `Q 0 ${outerH} 0 ${outerH - cr}`,
    `V ${cutoutH + cr}`,
    `Q 0 ${cutoutH} ${cr} ${cutoutH}`,
    'Z',
  ].join(' ');
}

function buildLShapeCavityPath(
  f: number,
  widthPx: number,
  heightPx: number,
  tallWidthPx: number,
  cutoutHPx: number,
  tallSide: 'left' | 'right'
): string {
  if (tallSide === 'left') {
    return [
      `M ${f} ${f}`,
      `H ${f + tallWidthPx}`,
      `V ${f + cutoutHPx}`,
      `H ${f + widthPx}`,
      `V ${f + heightPx}`,
      `H ${f}`,
      'Z',
    ].join(' ');
  }

  const lowWidthPx = widthPx - tallWidthPx;
  return [
    `M ${f} ${f + cutoutHPx}`,
    `H ${f + lowWidthPx}`,
    `V ${f}`,
    `H ${f + widthPx}`,
    `V ${f + heightPx}`,
    `H ${f}`,
    'Z',
  ].join(' ');
}

export interface BookSpineProps {
  rect: PlacedBookRect;
  shelf: Shelf;
  pxPerCm: number;
  editMode: boolean;
  isSelected: boolean;
  isHighlighted: boolean;
  isDimmed: boolean;
  isBeingDragged: boolean;
  bookRef?: (bookId: string, el: HTMLButtonElement | null) => void;
  onSelectBook: (bookId: string | null) => void;
  onOpenBookDetails?: (bookId: string) => void;
  onBookPointerDown?: (
    e: React.PointerEvent,
    book: Book,
    placement: Placement
  ) => void;
  onBookDoubleClick?: (book: Book, placement: Placement) => void;
  onBookKeyDown?: (
    e: React.KeyboardEvent<HTMLButtonElement>,
    book: Book,
    placement: Placement
  ) => void;
}

export const BookSpine: React.FC<BookSpineProps> = React.memo(({
  rect,
  shelf,
  pxPerCm,
  editMode,
  isSelected,
  isHighlighted,
  isDimmed,
  isBeingDragged,
  bookRef,
  onSelectBook,
  onOpenBookDetails,
  onBookPointerDown,
  onBookDoubleClick,
  onBookKeyDown,
}) => {
  const { book, placement } = rect;
  const buttonElRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!bookRef) return;
    bookRef(book.id, buttonElRef.current);
    return () => {
      bookRef(book.id, null);
    };
  }, [bookRef, book.id]);

  const overhang = getBookDepthOverhang(book, shelf);
  const renderedColor = getRenderedSpineColor(book.color);
  const textColor = getContrastTextColor(renderedColor);
  const bookWidthPx = rect.w * pxPerCm;
  const bookHeightPx = rect.h * pxPerCm;
  const isHorizontal = placement.orientation === 'horizontal';

  const spineThicknessPx = isHorizontal ? bookHeightPx : bookWidthPx;
  const fontSize = Math.max(11, Math.min(13, Math.floor(spineThicknessPx * 0.44)));
  const showText = spineThicknessPx >= 9.5;
  const isThinSpine = spineThicknessPx < 15;

  const isLoaned = Boolean(book.loaned_to);
  const isReading = book.reading_status === 'reading';
  const isFinished = book.reading_status === 'finished';
  const hasTopMarker = !editMode && (isReading || isLoaned);
  const hasBottomMarker = !editMode && isFinished;
  const markerGlyphSize = isThinSpine ? 8 : 10;

  return (
    <button
      type="button"
      ref={buttonElRef}
      className={`placed-book ${!editMode ? 'placed-book--readonly' : ''} ${
        isHorizontal ? 'placed-book--horizontal' : 'placed-book--vertical'
      } ${isThinSpine ? 'placed-book--thin' : ''} ${
        hasTopMarker ? 'placed-book--has-top-marker' : ''
      } ${hasBottomMarker ? 'placed-book--has-bottom-marker' : ''} ${
        isSelected ? 'placed-book--selected' : ''
      } ${isHighlighted ? 'placed-book--located' : ''} ${
        isDimmed ? 'placed-book--dimmed' : ''
      } ${isBeingDragged ? 'placed-book--dragging' : ''} ${
        overhang > 0 ? 'placed-book--overhang' : ''
      }`}
      style={{
        left: `${rect.x * pxPerCm}px`,
        bottom: `${rect.y * pxPerCm}px`,
        width: `${bookWidthPx}px`,
        height: `${bookHeightPx}px`,
        backgroundColor: renderedColor,
        color: textColor,
      }}
      aria-label={`${book.title}, ${isHorizontal ? 'lying flat' : 'standing'}${
        isReading ? ', currently reading' : isFinished ? ', finished' : ''
      }${isLoaned ? `, loaned to ${book.loaned_to}` : ''}${
        editMode ? '. Drag to move or use arrow keys.' : '. Tap to inspect.'
      }`}
      aria-pressed={isSelected}
      onClick={(e) => {
        if (editMode) return;
        e.stopPropagation();
        if (isSelected && onOpenBookDetails) {
          onOpenBookDetails(book.id);
        } else {
          onSelectBook(book.id);
        }
      }}
      onFocus={() => {
        if (editMode) onSelectBook(book.id);
      }}
      onPointerDown={
        editMode && onBookPointerDown
          ? (e) => onBookPointerDown(e, book, placement)
          : undefined
      }
      onDoubleClick={
        editMode && onBookDoubleClick
          ? (e) => {
              e.stopPropagation();
              onBookDoubleClick(book, placement);
            }
          : undefined
      }
      onKeyDown={
        editMode && onBookKeyDown
          ? (e) => onBookKeyDown(e, book, placement)
          : undefined
      }
    >
      <div className="placed-book__sheen" />

      {!editMode && isReading && (
        <span
          className="placed-book__marker placed-book__marker--reading"
          title="Currently reading"
          data-status-marker="reading"
        >
          <StatusMarkerGlyph kind="reading" size={markerGlyphSize} />
        </span>
      )}

      {showText && (
        <span className="placed-book__title" style={{ fontSize: `${fontSize}px` }}>
          {book.title}
        </span>
      )}

      {!editMode && isFinished && (
        <span
          className="placed-book__marker placed-book__marker--finished"
          title="Finished"
          data-status-marker="finished"
        >
          <StatusMarkerGlyph kind="finished" size={markerGlyphSize} />
        </span>
      )}

      {!editMode && isLoaned && (
        <span
          className={`placed-book__marker placed-book__marker--loaned ${
            isReading ? 'placed-book__marker--loaned-offset' : ''
          }`}
          title={`Loaned to ${book.loaned_to}`}
          data-status-marker="loaned"
        >
          <StatusMarkerGlyph kind="loaned" size={markerGlyphSize} />
        </span>
      )}

      {editMode && overhang > 0 && (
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
});

BookSpine.displayName = 'BookSpine';

export const ShelfCard: React.FC<ShelfCardProps> = React.memo(({
  shelf,
  placedBooks,
  stats,
  pxPerCm,
  editMode,
  showMeasurements = false,
  layoutSpan,
  selectedBookId,
  highlightedBookId = null,
  matchedBookIds = null,
  draggingBookId = null,
  ghost = null,
  isDropHover = false,
  cardRef,
  bookRef,
  onRegisterInterior,
  onBookPointerDown,
  onBookDoubleClick,
  onBookKeyDown,
  onSelectBook,
  onOpenBookDetails,
  onReturnAllToInventory,
}) => {
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, '');

  const { totalWidth, maxHeight } = getShelfBounds(shelf);
  const cutout = getCutoutRect(shelf);

  const widthPx = totalWidth * pxPerCm;
  const heightPx = maxHeight * pxPerCm;
  const outerW = widthPx + FRAME_THICKNESS * 2;
  const outerH = heightPx + FRAME_THICKNESS * 2;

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

  const { outerPath, cavityPath, topShadowRects, floorY } = useMemo(() => {
    const f = FRAME_THICKNESS;
    const fY = f + heightPx;
    if (shelf.type === 'rect') {
      return {
        outerPath: buildRectPath(0, 0, outerW, outerH, 6),
        cavityPath: buildRectPath(f, f, widthPx, heightPx, 1.5),
        topShadowRects: [{ x: f, y: f, w: widthPx, h: Math.min(20, heightPx * 0.14) }],
        floorY: fY,
      };
    }

    const tallWidthPx = shelf.tallWidth * pxPerCm;
    const lowHeightPx = shelf.lowHeight * pxPerCm;
    const cutoutHPx = Math.max(0, heightPx - lowHeightPx);
    const lowWidthPx = Math.max(0, widthPx - tallWidthPx);
    const stepX = shelf.tallSide === 'left' ? tallWidthPx + f * 2 : lowWidthPx;

    const shadows =
      shelf.tallSide === 'left'
        ? [
            { x: f, y: f, w: tallWidthPx, h: Math.min(20, heightPx * 0.14) },
            {
              x: f + tallWidthPx,
              y: f + cutoutHPx,
              w: lowWidthPx,
              h: Math.min(18, lowHeightPx * 0.16),
            },
          ]
        : [
            { x: f, y: f + cutoutHPx, w: lowWidthPx, h: Math.min(18, lowHeightPx * 0.16) },
            {
              x: f + lowWidthPx,
              y: f,
              w: tallWidthPx,
              h: Math.min(20, heightPx * 0.14),
            },
          ];

    return {
      outerPath: buildLShapeOuterPath(outerW, outerH, stepX, cutoutHPx, shelf.tallSide, 5),
      cavityPath: buildLShapeCavityPath(
        f,
        widthPx,
        heightPx,
        tallWidthPx,
        cutoutHPx,
        shelf.tallSide
      ),
      topShadowRects: shadows,
      floorY: fY,
    };
  }, [heightPx, outerH, outerW, pxPerCm, shelf, widthPx]);

  const yLabelStep = pxPerCm >= 18 ? 5 : 10;
  const yLabels = useMemo(() => {
    if (!showMeasurements) return [];
    const labels: number[] = [];
    const maxYTick = Math.floor(maxHeight);
    for (let cm = 0; cm <= maxYTick; cm += yLabelStep) {
      const nearTop = maxHeight - cm < 2.2;
      const nearLeftStep =
        shelf.type === 'l-shape' &&
        shelf.tallSide === 'right' &&
        Math.abs(shelf.lowHeight - cm) < 2.2;
      if (!nearTop && !nearLeftStep) {
        labels.push(cm);
      }
    }
    return labels;
  }, [maxHeight, shelf, showMeasurements, yLabelStep]);

  const xLabelStep = pxPerCm >= 18 ? 5 : 10;
  const xLabels = useMemo(() => {
    if (!showMeasurements) return [];
    const labels: number[] = [];
    const maxXTick = Math.floor(totalWidth);
    for (let cm = 0; cm <= maxXTick; cm += xLabelStep) {
      const nearEnd = totalWidth - cm < 2.8;
      const nearSplit = zoneSplitX !== null && Math.abs(zoneSplitX - cm) < 2.6;
      if (!nearEnd && !nearSplit) {
        labels.push(cm);
      }
    }
    return labels;
  }, [showMeasurements, totalWidth, xLabelStep, zoneSplitX]);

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
      onRegisterInterior?.(shelf.id, el);
    },
    [onRegisterInterior, shelf.id]
  );

  const matchCountOnShelf =
    !editMode && matchedBookIds
      ? placedBooks.filter((r) => matchedBookIds.has(r.book.id)).length
      : null;

  const spanClass =
    layoutSpan === 'full'
      ? 'shelf-card--full-row'
      : layoutSpan === 'half'
      ? 'shelf-card--half-row'
      : '';

  const frameGradId = `frame-grad-${uid}`;
  const cavityClipId = `cavity-clip-${uid}`;
  const topShadowGradId = `top-shadow-${uid}`;
  const gridMinorId = `grid-minor-${uid}`;
  const gridMajorId = `grid-major-${uid}`;

  return (
    <section
      ref={cardRef}
      className={`shelf-card ${!editMode ? 'shelf-card--readonly' : ''} ${
        showMeasurements ? 'shelf-card--measurements' : 'shelf-card--clean'
      } ${spanClass} ${isDropHover ? 'shelf-card--drop-active' : ''}`.trim()}
      data-shelf-id={shelf.id}
    >
      {/* Shelf Header */}
      <div className="shelf-card__header">
        <div className="shelf-card__title-group">
          <h2 className="shelf-card__title">{shelf.name}</h2>
          {showMeasurements && shelf.subtitle && (
            <span className="shelf-card__badge">{shelf.subtitle}</span>
          )}
          {showMeasurements && (
            <span className="shelf-card__dims mono">
              {shelf.type === 'rect'
                ? `${formatCm(shelf.width)} × ${formatCm(shelf.height)} cm · D ${formatCm(shelf.depth)} cm`
                : `${formatCm(shelf.totalWidth)} cm W · ${formatCm(shelf.tallHeight)}/${formatCm(shelf.lowHeight)} cm H · D ${formatCm(shelf.depth)} cm`}
            </span>
          )}
        </div>

        {editMode && onReturnAllToInventory ? (
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={stats.bookCount === 0}
            onClick={() => onReturnAllToInventory(shelf.id)}
            title="Move all books from this shelf back to Unplaced Inventory"
          >
            <CornerUpLeft size={13} />
            <span>Return All</span>
          </button>
        ) : (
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
        )}
      </div>

      {/* Real-World cm Scale Stage */}
      <div className={`shelf-stage-scroll ${!editMode ? 'shelf-stage-scroll--touch' : ''}`}>
        <div
          className={`shelf-stage ${
            showMeasurements ? 'shelf-stage--measured' : 'shelf-stage--clean'
          }`}
        >
          {showMeasurements &&
            shelf.type === 'l-shape' &&
            zoneSplitX !== null &&
            lowWidth !== null && (
              <div
                className="shelf-top-zones"
                style={{
                  width: `${widthPx}px`,
                  marginLeft: `${RULER_LEFT_WIDTH + FRAME_THICKNESS}px`,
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
            {/* Left Vertical Centimeter Ruler (Measurements only) */}
            {showMeasurements && (
              <div
                className="ruler-vertical ruler-vertical--left"
                style={{
                  ...rulerVars,
                  height: `${heightPx}px`,
                  marginTop: `${FRAME_THICKNESS}px`,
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
            )}

            {/* Architectural Frame Silhouette + Exact-Scale Interior */}
            <div
              className="shelf-frame"
              style={{
                width: `${outerW}px`,
                height: `${outerH}px`,
              }}
            >
              <svg
                className="shelf-frame__svg"
                width={outerW}
                height={outerH}
                viewBox={`0 0 ${outerW} ${outerH}`}
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id={frameGradId} x1="0" y1="0" x2="0.65" y2="1">
                    <stop offset="0%" stopColor="var(--frame-highlight)" />
                    <stop offset="28%" stopColor="var(--frame-outer)" />
                    <stop offset="76%" stopColor="var(--frame-mid)" />
                    <stop offset="100%" stopColor="var(--frame-inner)" />
                  </linearGradient>

                  <linearGradient id={topShadowGradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="rgba(0, 0, 0, 0.52)" />
                    <stop offset="100%" stopColor="rgba(0, 0, 0, 0)" />
                  </linearGradient>

                  <clipPath id={cavityClipId}>
                    <path d={cavityPath} />
                  </clipPath>

                  {showMeasurements && (
                    <>
                      <pattern
                        id={gridMinorId}
                        width={pxPerCm}
                        height={pxPerCm}
                        patternUnits="userSpaceOnUse"
                        x={FRAME_THICKNESS}
                        y={floorY}
                      >
                        <path
                          d={`M ${pxPerCm} 0 L 0 0 0 ${pxPerCm}`}
                          fill="none"
                          stroke="rgba(148, 163, 184, 0.08)"
                          strokeWidth="1"
                        />
                      </pattern>
                      <pattern
                        id={gridMajorId}
                        width={pxPerCm * 5}
                        height={pxPerCm * 5}
                        patternUnits="userSpaceOnUse"
                        x={FRAME_THICKNESS}
                        y={floorY}
                      >
                        <path
                          d={`M ${pxPerCm * 5} 0 L 0 0 0 ${pxPerCm * 5}`}
                          fill="none"
                          stroke="rgba(148, 163, 184, 0.16)"
                          strokeWidth="1"
                        />
                      </pattern>
                    </>
                  )}
                </defs>

                {/* True Outer Architectural Frame Silhouette */}
                <path
                  d={outerPath}
                  fill={`url(#${frameGradId})`}
                  stroke="var(--frame-edge)"
                  strokeWidth="1"
                />

                {/* Recessed True Inner Cavity */}
                <g clipPath={`url(#${cavityClipId})`}>
                  <rect
                    x={FRAME_THICKNESS}
                    y={FRAME_THICKNESS}
                    width={widthPx}
                    height={heightPx}
                    fill="var(--bg-niche)"
                  />

                  {showMeasurements && (
                    <>
                      <rect
                        x={FRAME_THICKNESS}
                        y={FRAME_THICKNESS}
                        width={widthPx}
                        height={heightPx}
                        fill={`url(#${gridMinorId})`}
                      />
                      <rect
                        x={FRAME_THICKNESS}
                        y={FRAME_THICKNESS}
                        width={widthPx}
                        height={heightPx}
                        fill={`url(#${gridMajorId})`}
                      />
                    </>
                  )}

                  {topShadowRects.map((s, idx) => (
                    <rect
                      key={idx}
                      x={s.x}
                      y={s.y}
                      width={s.w}
                      height={s.h}
                      fill={`url(#${topShadowGradId})`}
                    />
                  ))}
                </g>

                {/* Crisp Inner Cavity Rim & Subtle Shelf Floor Highlight */}
                <path
                  d={cavityPath}
                  fill="none"
                  stroke="rgba(0, 0, 0, 0.55)"
                  strokeWidth="1"
                />
                <line
                  x1={FRAME_THICKNESS}
                  y1={floorY + 0.5}
                  x2={FRAME_THICKNESS + widthPx}
                  y2={floorY + 0.5}
                  stroke="var(--frame-cavity-lip)"
                  strokeWidth="1"
                />
              </svg>

              <div
                ref={handleInteriorRef}
                className="shelf-interior"
                style={{
                  left: `${FRAME_THICKNESS}px`,
                  top: `${FRAME_THICKNESS}px`,
                  width: `${widthPx}px`,
                  height: `${heightPx}px`,
                }}
                onPointerDown={(e) => {
                  if (e.target === e.currentTarget) {
                    onSelectBook(null);
                  }
                }}
              >
                {showMeasurements && shelf.type === 'l-shape' && zoneSplitX !== null && (
                  <div
                    className="l-zone-divider"
                    style={{
                      left: `${zoneSplitX * pxPerCm}px`,
                      bottom: 0,
                      height: `${shelf.lowHeight * pxPerCm}px`,
                    }}
                  />
                )}

                {/* Subtle Cutout Dimension Readout ONLY when Measurements are toggled on */}
                {showMeasurements && cutout && cutout.w * pxPerCm >= 76 && (
                  <div
                    className="l-cutout-measure"
                    style={{
                      left: `${cutout.x * pxPerCm}px`,
                      bottom: `${cutout.y * pxPerCm}px`,
                      width: `${cutout.w * pxPerCm}px`,
                      height: `${cutout.h * pxPerCm}px`,
                    }}
                  >
                    <span className="l-cutout-measure__dims mono">
                      {formatCm(cutout.w)} × {formatCm(cutout.h)} cm
                    </span>
                  </div>
                )}

                {/* Placed Books */}
                {placedBooks.map((rect) => {
                  const bookId = rect.book.id;
                  return (
                    <BookSpine
                      key={bookId}
                      rect={rect}
                      shelf={shelf}
                      pxPerCm={pxPerCm}
                      editMode={editMode}
                      isSelected={selectedBookId === bookId}
                      isHighlighted={highlightedBookId === bookId}
                      isDimmed={
                        !editMode &&
                        matchedBookIds !== null &&
                        !matchedBookIds.has(bookId)
                      }
                      isBeingDragged={editMode && draggingBookId === bookId}
                      bookRef={bookRef}
                      onSelectBook={onSelectBook}
                      onOpenBookDetails={onOpenBookDetails}
                      onBookPointerDown={onBookPointerDown}
                      onBookDoubleClick={onBookDoubleClick}
                      onBookKeyDown={onBookKeyDown}
                    />
                  );
                })}

                {/* Snap Guide Lines while dragging */}
                {editMode && ghost && ghost.valid && ghost.guideX !== undefined && (
                  <div
                    className="snap-guide-x"
                    style={{
                      transform: `translate3d(${ghost.guideX * pxPerCm}px, 0, 0)`,
                    }}
                  />
                )}
                {editMode && ghost && ghost.valid && ghost.guideY !== undefined && ghost.guideY > 0 && (
                  <div
                    className="snap-guide-y"
                    style={{
                      transform: `translate3d(0, ${-ghost.guideY * pxPerCm}px, 0)`,
                    }}
                  />
                )}

                {/* Live Drag Ghost Preview */}
                {editMode && ghost && (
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

            {showMeasurements && shelf.type === 'l-shape' && shelf.tallSide === 'left' && (
              <div
                className="ruler-vertical ruler-vertical--right"
                style={{
                  height: `${heightPx}px`,
                  marginTop: `${FRAME_THICKNESS}px`,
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

          {showMeasurements && (
            <div
              className="ruler-horizontal"
              style={{
                ...rulerVars,
                width: `${widthPx}px`,
                marginLeft: `${RULER_LEFT_WIDTH + FRAME_THICKNESS}px`,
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
          )}
        </div>
      </div>

      {/* Shelf Space Metrics (Measurements Overlay Only) */}
      {showMeasurements && (
        <div className={`shelf-stats ${!editMode ? 'shelf-stats--compact' : ''}`}>
          {editMode && (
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
          )}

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
      )}
    </section>
  );
});

ShelfCard.displayName = 'ShelfCard';
