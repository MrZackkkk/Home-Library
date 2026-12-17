export type Orientation = 'vertical' | 'horizontal';

export type ReadingStatus = 'unread' | 'reading' | 'finished';

export type NoteType = 'note' | 'quote' | 'thought';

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
  reading_status?: ReadingStatus;
  started_at?: string | null;
  finished_at?: string | null;
  loaned_to?: string | null;
  loaned_at?: string | null;
  created_at?: string;
  updated_at?: string;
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

export interface BookNote {
  id: string;
  book_id: string;
  type: NoteType;
  content: string;
  page_number: string | null;
  created_at: string;
  updated_at: string;
}

export interface DeletedBookSummary extends Book {
  deleted_at: string;
  notes_count: number;
}

export interface LibraryState {
  version: number;
  revision?: number;
  layoutRevision?: number;
  metadataRevision?: number;
  privateFieldsHidden?: boolean;
  shelves: Shelf[];
  books: Book[];
  placements: Placement[];
  notes?: BookNote[];
}

export interface ShelfPlacementsUpdate {
  shelfId: string;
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

export interface OrientationFitOption {
  fits: boolean;
  x?: number;
  y?: number;
  stacked?: boolean;
  zone?: 'full' | 'tall' | 'low' | 'spanning';
  verticalClearanceCm?: number;
  reason?: string;
}

export interface ShelfFitEvaluation {
  shelf: Shelf;
  standing: OrientationFitOption;
  flat: OrientationFitOption;
  depthOk: boolean;
  /** Positive = spare depth in cm, negative = overhang in cm */
  depthMarginCm: number;
  overhangCm: number;
  freeFloorWidthCm: number;
}
