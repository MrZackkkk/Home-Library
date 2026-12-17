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
  height: number;
  width: number;
  depth: number;
  reading_status: ReadingStatus;
  started_at: string | null;
  finished_at: string | null;
  loaned_to: string | null;
  loaned_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Placement {
  bookId: string;
  shelfId: string;
  x: number;
  y: number;
  orientation: Orientation;
  rotated?: boolean;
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

export interface FullLibraryResponse {
  version: number;
  revision: number;
  layoutRevision: number;
  metadataRevision: number;
  privateFieldsHidden: boolean;
  shelves: Shelf[];
  books: Book[];
  placements: Placement[];
  notes: BookNote[];
}
