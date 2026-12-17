import type {
  Book,
  Orientation,
  PlacedBookRect,
  Placement,
  RectCm,
  Shelf,
  ShelfStats,
  SnapResult,
} from '../types';

export const EPS = 1e-4;
export const SNAP_X_CM = 0.85;
export const COLLISION_NUDGE_X_CM = 1.6;

export function roundCm(value: number): number {
  return Math.round(value * 100) / 100;
}

export function formatCm(value: number, decimals = 1): string {
  return value.toFixed(decimals);
}

export function getShelfBounds(shelf: Shelf): { totalWidth: number; maxHeight: number } {
  if (shelf.type === 'rect') {
    return { totalWidth: shelf.width, maxHeight: shelf.height };
  }
  return { totalWidth: shelf.totalWidth, maxHeight: shelf.tallHeight };
}

export function getCutoutRect(shelf: Shelf): RectCm | null {
  if (shelf.type === 'rect') return null;
  const lowWidth = roundCm(shelf.totalWidth - shelf.tallWidth);
  const cutoutHeight = roundCm(shelf.tallHeight - shelf.lowHeight);
  if (shelf.tallSide === 'left') {
    return {
      x: shelf.tallWidth,
      y: shelf.lowHeight,
      w: lowWidth,
      h: cutoutHeight,
    };
  }
  return {
    x: 0,
    y: shelf.lowHeight,
    w: lowWidth,
    h: cutoutHeight,
  };
}

export function getShelfUsableAreaCm2(shelf: Shelf): number {
  if (shelf.type === 'rect') {
    return roundCm(shelf.width * shelf.height);
  }
  const lowWidth = shelf.totalWidth - shelf.tallWidth;
  return roundCm(shelf.tallWidth * shelf.tallHeight + lowWidth * shelf.lowHeight);
}

export function getVisualDimensions(
  book: Pick<Book, 'width' | 'height'>,
  orientation: Orientation
): { w: number; h: number } {
  if (orientation === 'vertical') {
    return { w: book.width, h: book.height };
  }
  return { w: book.height, h: book.width };
}

export function getCeilingAtSpan(shelf: Shelf, x: number, w: number): number {
  if (shelf.type === 'rect') {
    return shelf.height;
  }
  if (shelf.tallSide === 'left') {
    // Enters right low zone if right edge extends past tallWidth
    return x + w > shelf.tallWidth + EPS ? shelf.lowHeight : shelf.tallHeight;
  }
  // Mirrored: left low zone is [0, totalWidth - tallWidth]
  const lowWidth = shelf.totalWidth - shelf.tallWidth;
  return x < lowWidth - EPS ? shelf.lowHeight : shelf.tallHeight;
}

export function rectsOverlap(a: RectCm, b: RectCm): boolean {
  return (
    a.x < b.x + b.w - EPS &&
    a.x + a.w > b.x + EPS &&
    a.y < b.y + b.h - EPS &&
    a.y + a.h > b.y + EPS
  );
}

export function getPlacedBookRects(
  shelfId: string,
  placements: Placement[],
  bookMap: Map<string, Book>,
  ignoreBookId?: string
): PlacedBookRect[] {
  const result: PlacedBookRect[] = [];
  for (const placement of placements) {
    if (placement.shelfId !== shelfId) continue;
    if (ignoreBookId && placement.bookId === ignoreBookId) continue;
    const book = bookMap.get(placement.bookId);
    if (!book) continue;
    const { w, h } = getVisualDimensions(book, placement.orientation);
    result.push({
      book,
      placement,
      x: placement.x,
      y: placement.y,
      w,
      h,
    });
  }
  return result;
}

export function validateRectInShelf(
  shelf: Shelf,
  rect: RectCm,
  others: RectCm[]
): { valid: true } | { valid: false; reason: string } {
  const { totalWidth, maxHeight } = getShelfBounds(shelf);

  if (rect.w > totalWidth + EPS) {
    return { valid: false, reason: 'Too wide for shelf' };
  }
  if (rect.x < -EPS || rect.x + rect.w > totalWidth + EPS) {
    return { valid: false, reason: 'Outside shelf walls' };
  }
  if (rect.y < -EPS) {
    return { valid: false, reason: 'Below shelf floor' };
  }
  if (rect.y + rect.h > maxHeight + EPS) {
    return { valid: false, reason: 'Too tall for shelf' };
  }

  const cutout = getCutoutRect(shelf);
  if (cutout && rectsOverlap(rect, cutout)) {
    return { valid: false, reason: 'Blocked by L-cutout' };
  }

  for (const other of others) {
    if (rectsOverlap(rect, other)) {
      return { valid: false, reason: 'Overlaps another book' };
    }
  }

  return { valid: true };
}

/**
 * Computes total horizontal width supported directly underneath `y` across shelf floor or top surfaces of other books.
 */
export function computeSupportWidth(
  x: number,
  w: number,
  y: number,
  others: RectCm[]
): number {
  if (y <= EPS) return w;

  const intervals: [number, number][] = [];
  for (const other of others) {
    const top = roundCm(other.y + other.h);
    if (Math.abs(top - y) <= 0.025) {
      const start = Math.max(x, other.x);
      const end = Math.min(x + w, other.x + other.w);
      if (end - start > EPS) {
        intervals.push([start, end]);
      }
    }
  }

  if (intervals.length === 0) return 0;
  intervals.sort((a, b) => a[0] - b[0]);

  let total = 0;
  let curStart = intervals[0][0];
  let curEnd = intervals[0][1];
  for (let i = 1; i < intervals.length; i++) {
    const [s, e] = intervals[i];
    if (s <= curEnd + EPS) {
      curEnd = Math.max(curEnd, e);
    } else {
      total += curEnd - curStart;
      curStart = s;
      curEnd = e;
    }
  }
  total += curEnd - curStart;
  return total;
}

function getMinimumRequiredSupport(w: number): number {
  return Math.min(w * 0.18, 0.45);
}

/**
 * Finds all valid resting heights `y` at horizontal position `x` for a rectangle of size (w, h).
 */
export function getValidRestingHeights(
  shelf: Shelf,
  x: number,
  w: number,
  h: number,
  others: RectCm[]
): number[] {
  const candidates = new Set<number>([0]);
  for (const other of others) {
    if (x < other.x + other.w - EPS && x + w > other.x + EPS) {
      candidates.add(roundCm(other.y + other.h));
    }
  }

  const sorted = Array.from(candidates).sort((a, b) => a - b);
  const valid: number[] = [];
  const minSupport = getMinimumRequiredSupport(w);

  for (const y of sorted) {
    const check = validateRectInShelf(shelf, { x, y, w, h }, others);
    if (!check.valid) continue;
    if (y > EPS) {
      const support = computeSupportWidth(x, w, y, others);
      if (support < minSupport - EPS) continue;
    }
    valid.push(y);
  }
  return valid;
}

/**
 * Picks the best valid resting height `y` given the user's desired cursor `rawY`.
 */
export function pickRestingHeight(
  shelf: Shelf,
  x: number,
  w: number,
  h: number,
  rawY: number,
  others: RectCm[]
): number | null {
  const validHeights = getValidRestingHeights(shelf, x, w, h, others);
  if (validHeights.length === 0) return null;

  // Prefer the highest resting surface at or just below the pointer (+1.5cm forgiveness)
  let bestAtOrBelow: number | null = null;
  for (const y of validHeights) {
    if (y <= rawY + 1.5) {
      bestAtOrBelow = y;
    }
  }
  if (bestAtOrBelow !== null) return bestAtOrBelow;

  // Otherwise pointer is below the lowest valid surface (e.g. hovering over a horizontal book on the floor)
  // so snap up onto the lowest clear surface above it.
  return validHeights[0];
}

interface XSnapCandidate {
  x: number;
  guideX: number;
  distance: number;
}

function collectXSnapCandidates(
  shelf: Shelf,
  w: number,
  clampedX: number,
  others: RectCm[]
): XSnapCandidate[] {
  const { totalWidth } = getShelfBounds(shelf);
  const maxX = Math.max(0, roundCm(totalWidth - w));

  const map = new Map<number, XSnapCandidate>();
  const add = (xVal: number, guideX: number) => {
    const x = roundCm(xVal);
    if (x < -EPS || x > maxX + EPS) return;
    const clamped = Math.max(0, Math.min(maxX, x));
    const distance = Math.abs(clamped - clampedX);
    const existing = map.get(clamped);
    if (!existing || distance < existing.distance) {
      map.set(clamped, { x: clamped, guideX: roundCm(guideX), distance });
    }
  };

  // Outer shelf walls
  add(0, 0);
  add(totalWidth - w, totalWidth);

  // L-shape cutout step edge
  if (shelf.type === 'l-shape') {
    const stepX =
      shelf.tallSide === 'left'
        ? shelf.tallWidth
        : roundCm(shelf.totalWidth - shelf.tallWidth);
    add(stepX - w, stepX);
    add(stepX, stepX);
  }

  // Neighbor edges and stack alignments
  for (const other of others) {
    add(other.x + other.w, other.x + other.w); // flush right of neighbor
    add(other.x - w, other.x); // flush left of neighbor
    add(other.x, other.x); // left-align on stack
    add(other.x + other.w - w, other.x + other.w); // right-align on stack
    add(other.x + (other.w - w) / 2, other.x + other.w / 2); // centered on stack
  }

  return Array.from(map.values()).sort((a, b) => a.distance - b.distance);
}

/**
 * Computes snapped & gravity-settled placement for a dragged book on a shelf.
 */
export function computeSnappedPlacement(
  shelf: Shelf,
  w: number,
  h: number,
  rawX: number,
  rawY: number,
  others: RectCm[],
  options?: { disableHorizontalSnap?: boolean }
): SnapResult {
  const { totalWidth, maxHeight } = getShelfBounds(shelf);

  if (w > totalWidth + EPS) {
    return {
      valid: false,
      x: 0,
      y: 0,
      w,
      h,
      reason: `Too wide (${formatCm(w)} > ${formatCm(totalWidth)} cm)`,
      snappedX: false,
      snappedY: false,
    };
  }

  const maxX = roundCm(totalWidth - w);
  const clampedX = roundCm(Math.max(0, Math.min(maxX, rawX)));
  const candidates = collectXSnapCandidates(shelf, w, clampedX, others);

  // 1. Try magnetic horizontal snap candidates within SNAP_X_CM
  if (!options?.disableHorizontalSnap) {
    for (const cand of candidates) {
      if (cand.distance > SNAP_X_CM) break;
      const y = pickRestingHeight(shelf, cand.x, w, h, rawY, others);
      if (y !== null) {
        return {
          valid: true,
          x: cand.x,
          y,
          w,
          h,
          snappedX: true,
          snappedY: true,
          guideX: cand.guideX,
          guideY: y,
        };
      }
    }
  }

  // 2. Try exact clampedX with gravity
  const exactY = pickRestingHeight(shelf, clampedX, w, h, rawY, others);
  if (exactY !== null) {
    return {
      valid: true,
      x: clampedX,
      y: exactY,
      w,
      h,
      snappedX: false,
      snappedY: true,
      guideY: exactY,
    };
  }

  // 3. Collision-avoidance nudge: if exactX is blocked by a neighbor or L-cutout step,
  // try the nearest valid snap edge within COLLISION_NUDGE_X_CM so books click cleanly beside bookends/walls.
  if (!options?.disableHorizontalSnap) {
    for (const cand of candidates) {
      if (cand.distance > COLLISION_NUDGE_X_CM) break;
      const y = pickRestingHeight(shelf, cand.x, w, h, rawY, others);
      if (y !== null) {
        return {
          valid: true,
          x: cand.x,
          y,
          w,
          h,
          snappedX: true,
          snappedY: true,
          guideX: cand.guideX,
          guideY: y,
        };
      }
    }
  }

  // 4. Invalid: compute descriptive reason for the red ghost preview
  const previewY = roundCm(Math.max(0, Math.min(Math.max(0, maxHeight - h), rawY)));
  const checkAtFloor = validateRectInShelf(shelf, { x: clampedX, y: 0, w, h }, others);
  const checkAtCursor = validateRectInShelf(shelf, { x: clampedX, y: previewY, w, h }, others);
  let reason = !checkAtCursor.valid
    ? checkAtCursor.reason
    : !checkAtFloor.valid
    ? checkAtFloor.reason
    : 'Cannot place here';

  if (h > maxHeight + EPS) {
    reason = `Too tall (${formatCm(h)} > ${formatCm(maxHeight)} cm)`;
  } else {
    const ceiling = getCeilingAtSpan(shelf, clampedX, w);
    if (h > ceiling + EPS) {
      reason = `Hits L-cutout (max ${formatCm(ceiling)} cm)`;
    }
  }

  return {
    valid: false,
    x: clampedX,
    y: previewY,
    w,
    h,
    reason,
    snappedX: false,
    snappedY: false,
  };
}

/**
 * Attempts to rotate an already-placed book in place (with small local adjustments if near walls/cutout/neighbors).
 */
export function findRotationPlacement(
  shelf: Shelf,
  book: Book,
  current: Placement,
  others: RectCm[]
): Placement | null {
  const nextOrientation: Orientation =
    current.orientation === 'vertical' ? 'horizontal' : 'vertical';
  const oldDims = getVisualDimensions(book, current.orientation);
  const { w, h } = getVisualDimensions(book, nextOrientation);
  const { totalWidth } = getShelfBounds(shelf);

  if (w > totalWidth + EPS) return null;

  const maxX = roundCm(totalWidth - w);
  const centerX = current.x + oldDims.w / 2;

  const xCandidates = new Set<number>([
    roundCm(Math.max(0, Math.min(maxX, current.x))),
    roundCm(Math.max(0, Math.min(maxX, centerX - w / 2))),
    roundCm(Math.max(0, Math.min(maxX, current.x + oldDims.w - w))),
    0,
    maxX,
  ]);

  if (shelf.type === 'l-shape') {
    const stepX =
      shelf.tallSide === 'left'
        ? shelf.tallWidth
        : roundCm(shelf.totalWidth - shelf.tallWidth);
    if (stepX - w >= 0 && stepX - w <= maxX) xCandidates.add(roundCm(stepX - w));
    if (stepX >= 0 && stepX <= maxX) xCandidates.add(roundCm(stepX));
  }

  for (const other of others) {
    const right = roundCm(other.x + other.w);
    const left = roundCm(other.x - w);
    if (right >= 0 && right <= maxX) xCandidates.add(right);
    if (left >= 0 && left <= maxX) xCandidates.add(left);
    if (other.x >= 0 && other.x <= maxX) xCandidates.add(roundCm(other.x));
  }

  // Also sample every 1 cm along the shelf as a fallback if local spots are tight
  for (let sx = 0; sx <= maxX; sx = roundCm(sx + 1)) {
    xCandidates.add(sx);
  }

  let best: { x: number; y: number; score: number } | null = null;
  for (const x of xCandidates) {
    const validYs = getValidRestingHeights(shelf, x, w, h, others);
    for (const y of validYs) {
      const score = Math.abs(x - current.x) + Math.abs(y - current.y) * 1.5;
      if (!best || score < best.score) {
        best = { x, y, score };
      }
    }
  }

  if (!best) return null;

  return {
    bookId: current.bookId,
    shelfId: current.shelfId,
    x: best.x,
    y: best.y,
    orientation: nextOrientation,
  };
}

/**
 * Gravity settle pass for a single shelf: ensures no book floats after edits/removals/resizing,
 * and evicts any books that no longer fit inside the shelf after dimension edits.
 */
export function settleShelfPlacements(
  shelf: Shelf,
  allPlacements: Placement[],
  bookMap: Map<string, Book>
): { placements: Placement[]; evictedBookIds: string[] } {
  const otherShelfPlacements = allPlacements.filter((p) => p.shelfId !== shelf.id);
  const shelfPlacements = allPlacements
    .filter((p) => p.shelfId === shelf.id)
    .sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));

  const settledRects: RectCm[] = [];
  const settledPlacements: Placement[] = [];
  const evictedBookIds: string[] = [];

  for (const p of shelfPlacements) {
    const book = bookMap.get(p.bookId);
    if (!book) continue;
    const { w, h } = getVisualDimensions(book, p.orientation);
    const { totalWidth } = getShelfBounds(shelf);

    // Clamp x slightly if shelf shrunk by a hair, else test validity
    const clampedX = roundCm(Math.max(0, Math.min(Math.max(0, totalWidth - w), p.x)));
    const validYs = getValidRestingHeights(shelf, clampedX, w, h, settledRects);

    // Pick lowest valid resting surface <= p.y + 0.05 (gravity pulls downward!)
    const atOrBelow = validYs.filter((y) => y <= p.y + 0.05);
    const targetY =
      atOrBelow.length > 0
        ? atOrBelow[atOrBelow.length - 1]
        : validYs.length > 0
        ? validYs[0]
        : null;

    if (targetY !== null && w <= totalWidth + EPS) {
      const settled: Placement = {
        ...p,
        x: clampedX,
        y: targetY,
      };
      settledPlacements.push(settled);
      settledRects.push({ x: settled.x, y: settled.y, w, h });
    } else {
      evictedBookIds.push(p.bookId);
    }
  }

  return {
    placements: [...otherShelfPlacements, ...settledPlacements],
    evictedBookIds,
  };
}

/**
 * Computes real-time free space metrics and depth warnings for a shelf.
 */
export function computeShelfStats(
  shelf: Shelf,
  placements: Placement[],
  bookMap: Map<string, Book>
): ShelfStats {
  const rects = getPlacedBookRects(shelf.id, placements, bookMap);
  const { totalWidth } = getShelfBounds(shelf);
  const usableAreaCm2 = getShelfUsableAreaCm2(shelf);

  let occupiedAreaCm2 = 0;
  const overhangBooks: { book: Book; overhangCm: number }[] = [];
  const floorIntervals: [number, number][] = [];

  for (const r of rects) {
    occupiedAreaCm2 += r.w * r.h;
    if (r.book.depth > shelf.depth + EPS) {
      overhangBooks.push({
        book: r.book,
        overhangCm: roundCm(r.book.depth - shelf.depth),
      });
    }
    if (r.y <= EPS) {
      floorIntervals.push([r.x, r.x + r.w]);
    }
  }

  occupiedAreaCm2 = roundCm(occupiedAreaCm2);
  const occupiedPercent =
    usableAreaCm2 > 0 ? Math.min(100, roundCm((occupiedAreaCm2 / usableAreaCm2) * 100)) : 0;

  // Merge floor intervals to calculate remaining free floor width
  let coveredFloor = 0;
  if (floorIntervals.length > 0) {
    floorIntervals.sort((a, b) => a[0] - b[0]);
    let curStart = floorIntervals[0][0];
    let curEnd = floorIntervals[0][1];
    for (let i = 1; i < floorIntervals.length; i++) {
      const [s, e] = floorIntervals[i];
      if (s <= curEnd + EPS) {
        curEnd = Math.max(curEnd, e);
      } else {
        coveredFloor += curEnd - curStart;
        curStart = s;
        curEnd = e;
      }
    }
    coveredFloor += curEnd - curStart;
  }
  const freeFloorWidthCm = roundCm(Math.max(0, totalWidth - coveredFloor));

  if (shelf.type === 'rect') {
    let maxTop = 0;
    for (const r of rects) {
      maxTop = Math.max(maxTop, r.y + r.h);
    }
    return {
      bookCount: rects.length,
      overhangCount: overhangBooks.length,
      overhangBooks,
      occupiedAreaCm2,
      usableAreaCm2,
      occupiedPercent,
      freeFloorWidthCm,
      totalWidthCm: totalWidth,
      verticalClearanceCm: roundCm(Math.max(0, shelf.height - maxTop)),
    };
  }

  // L-shaped niche zone clearances
  const lowWidth = roundCm(shelf.totalWidth - shelf.tallWidth);
  const tallRange: [number, number] =
    shelf.tallSide === 'left' ? [0, shelf.tallWidth] : [lowWidth, shelf.totalWidth];
  const lowRange: [number, number] =
    shelf.tallSide === 'left' ? [shelf.tallWidth, shelf.totalWidth] : [0, lowWidth];

  let tallMaxTop = 0;
  let lowMaxTop = 0;

  for (const r of rects) {
    if (r.x < tallRange[1] - EPS && r.x + r.w > tallRange[0] + EPS) {
      tallMaxTop = Math.max(tallMaxTop, r.y + r.h);
    }
    if (r.x < lowRange[1] - EPS && r.x + r.w > lowRange[0] + EPS) {
      lowMaxTop = Math.max(lowMaxTop, r.y + r.h);
    }
  }

  return {
    bookCount: rects.length,
    overhangCount: overhangBooks.length,
    overhangBooks,
    occupiedAreaCm2,
    usableAreaCm2,
    occupiedPercent,
    freeFloorWidthCm,
    totalWidthCm: totalWidth,
    tallZoneClearanceCm: roundCm(Math.max(0, shelf.tallHeight - tallMaxTop)),
    lowZoneClearanceCm: roundCm(Math.max(0, shelf.lowHeight - lowMaxTop)),
    tallZoneHeightCm: shelf.tallHeight,
    lowZoneHeightCm: shelf.lowHeight,
  };
}

export function getBookDepthOverhang(book: Book, shelf: Shelf): number {
  const diff = book.depth - shelf.depth;
  return diff > EPS ? roundCm(diff) : 0;
}
