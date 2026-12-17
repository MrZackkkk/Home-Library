export type Orientation = 'vertical' | 'horizontal';

export interface RectShelf {
  id: string;
  name: string;
  subtitle?: string;
  type: 'rect';
  width: number;
  height: number;
  depth: number;
}

export interface LShapeShelf {
  id: string;
  name: string;
  subtitle?: string;
  type: 'l-shape';
  tallSide: 'left' | 'right';
  totalWidth: number;
  tallWidth: number;
  tallHeight: number;
  lowHeight: number;
  depth: number;
}

export type Shelf = RectShelf | LShapeShelf;

export interface Book {
  id: string;
  title: string;
  color: string;
  /** Standing height in cm */
  height: number;
  /** Spine thickness in cm */
  width: number;
  /** Front-to-back cover depth in cm */
  depth: number;
}

export interface Placement {
  bookId: string;
  shelfId: string;
  /** Left edge in cm from shelf interior left wall */
  x: number;
  /** Bottom edge in cm from shelf interior floor (y=0 is floor) */
  y: number;
  orientation: Orientation;
}

export interface LibraryState {
  version: number;
  shelves: Shelf[];
  books: Book[];
  placements: Placement[];
}

export interface RectCm {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacedBookRect extends RectCm {
  book: Book;
  placement: Placement;
}

export interface SnapResult extends RectCm {
  valid: boolean;
  reason?: string;
  snappedX: boolean;
  snappedY: boolean;
  guideX?: number;
  guideY?: number;
}

export interface ShelfStats {
  bookCount: number;
  overhangCount: number;
  overhangBooks: { book: Book; overhangCm: number }[];
  occupiedAreaCm2: number;
  usableAreaCm2: number;
  occupiedPercent: number;
  freeFloorWidthCm: number;
  totalWidthCm: number;
  verticalClearanceCm?: number;
  tallZoneClearanceCm?: number;
  lowZoneClearanceCm?: number;
  tallZoneHeightCm?: number;
  lowZoneHeightCm?: number;
}
