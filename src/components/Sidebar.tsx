import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Copy,
  GripVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  BOOK_COLOR_PRESETS,
  getContrastTextColor,
  normalizeHex,
} from '../engine/defaults';
import { formatCm } from '../engine/physics';
import { getRenderedSpineColor } from '../engine/spineColor';
import { BOOK_LIMITS } from '../shared/validation';
import type { Book, Placement, Shelf } from '../types';

export interface BookDraft {
  title: string;
  color: string;
  height: number;
  width: number;
  depth: number;
}

interface SidebarProps {
  books: Book[];
  placements: Placement[];
  shelves: Shelf[];
  editingBook: Book | null;
  selectedBookId: string | null;
  isInventoryDropHover: boolean;
  isMobileOpen?: boolean;
  onCloseMobile?: () => void;
  sidebarRef: React.RefObject<HTMLElement>;
  onAddBook: (draft: BookDraft) => void;
  onUpdateBook: (bookId: string, draft: BookDraft) => void;
  onCancelEdit: () => void;
  onStartEditBook: (book: Book) => void;
  onDuplicateBook: (book: Book) => void;
  onDeleteBook: (bookId: string) => void;
  onSelectBook: (bookId: string | null) => void;
  onInventoryPointerDown: (e: React.PointerEvent, book: Book) => void;
}

const DEFAULT_DRAFT = {
  title: '',
  color: '#3A4E8C',
  hexInput: '#3A4E8C',
  height: '22.0',
  width: '2.8',
  depth: '15.0',
};

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  books,
  placements,
  shelves,
  editingBook,
  selectedBookId,
  isInventoryDropHover,
  isMobileOpen = false,
  onCloseMobile,
  sidebarRef,
  onAddBook,
  onUpdateBook,
  onCancelEdit,
  onStartEditBook,
  onDuplicateBook,
  onDeleteBook,
  onSelectBook,
  onInventoryPointerDown,
}) => {
  const [title, setTitle] = useState(DEFAULT_DRAFT.title);
  const [color, setColor] = useState(DEFAULT_DRAFT.color);
  const [hexInput, setHexInput] = useState(DEFAULT_DRAFT.hexInput);
  const [height, setHeight] = useState(DEFAULT_DRAFT.height);
  const [width, setWidth] = useState(DEFAULT_DRAFT.width);
  const [depth, setDepth] = useState(DEFAULT_DRAFT.depth);
  const [formError, setFormError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'unplaced' | 'all'>('unplaced');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (editingBook) {
      setTitle(editingBook.title);
      setColor(editingBook.color);
      setHexInput(editingBook.color);
      setHeight(String(editingBook.height));
      setWidth(String(editingBook.width));
      setDepth(String(editingBook.depth));
      setFormError(null);
    }
  }, [editingBook]);

  const placementByBookId = useMemo(
    () => new Map(placements.map((p) => [p.bookId, p])),
    [placements]
  );
  const shelfNameById = useMemo(
    () => new Map(shelves.map((s) => [s.id, s.name])),
    [shelves]
  );

  const unplacedBooks = useMemo(
    () => books.filter((b) => !placementByBookId.has(b.id)),
    [books, placementByBookId]
  );

  const filteredBooks = useMemo(() => {
    const source = activeTab === 'unplaced' ? unplacedBooks : books;
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return source;
    return source.filter((b) => b.title.toLowerCase().includes(needle));
  }, [activeTab, books, searchQuery, unplacedBooks]);

  const handleColorPickerChange = (nextColor: string) => {
    const upper = nextColor.toUpperCase();
    setColor(upper);
    setHexInput(upper);
  };

  const handleHexInputChange = (val: string) => {
    setHexInput(val);
    const normalized = normalizeHex(val);
    if (normalized) {
      setColor(normalized);
    }
  };

  const handleHexInputBlur = () => {
    const normalized = normalizeHex(hexInput);
    if (normalized) {
      setColor(normalized);
      setHexInput(normalized);
    } else {
      setHexInput(color);
    }
  };

  const resetForm = () => {
    setTitle('');
    setHeight('22.0');
    setWidth('2.8');
    setDepth('15.0');
    // Pick next nice preset color automatically
    const nextColor =
      BOOK_COLOR_PRESETS[books.length % BOOK_COLOR_PRESETS.length];
    setColor(nextColor);
    setHexInput(nextColor);
    setFormError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    const h = parseFloat(height);
    const w = parseFloat(width);
    const d = parseFloat(depth);
    const validHex = normalizeHex(hexInput) ?? color;

    if (!trimmedTitle || trimmedTitle.length > BOOK_LIMITS.titleMaxLength) {
      setFormError(
        `Title must be between ${BOOK_LIMITS.titleMinLength} and ${BOOK_LIMITS.titleMaxLength} characters.`
      );
      return;
    }
    if (!(h >= BOOK_LIMITS.heightMinCm && h <= BOOK_LIMITS.heightMaxCm)) {
      setFormError(
        `Height must be between ${BOOK_LIMITS.heightMinCm} and ${BOOK_LIMITS.heightMaxCm} cm.`
      );
      return;
    }
    if (!(w >= BOOK_LIMITS.widthMinCm && w <= BOOK_LIMITS.widthMaxCm)) {
      setFormError(
        `Spine width must be between ${BOOK_LIMITS.widthMinCm} and ${BOOK_LIMITS.widthMaxCm} cm.`
      );
      return;
    }
    if (!(d >= BOOK_LIMITS.depthMinCm && d <= BOOK_LIMITS.depthMaxCm)) {
      setFormError(
        `Depth must be between ${BOOK_LIMITS.depthMinCm} and ${BOOK_LIMITS.depthMaxCm} cm.`
      );
      return;
    }

    setFormError(null);
    const draft: BookDraft = {
      title: trimmedTitle,
      color: validHex,
      height: Math.round(h * 100) / 100,
      width: Math.round(w * 100) / 100,
      depth: Math.round(d * 100) / 100,
    };

    if (editingBook) {
      onUpdateBook(editingBook.id, draft);
      onCancelEdit();
      resetForm();
    } else {
      onAddBook(draft);
      resetForm();
    }
  };

  const renderedPreviewColor = getRenderedSpineColor(color);
  const previewTextColor = getContrastTextColor(renderedPreviewColor);

  return (
    <aside
      ref={sidebarRef}
      className={`sidebar ${
        isInventoryDropHover ? 'sidebar--drop-hover' : ''
      } ${isMobileOpen ? 'sidebar--mobile-open' : ''}`}
    >
      {/* Narrow-viewport Drawer Header */}
      {onCloseMobile && (
        <div className="sidebar__mobile-header">
          <span className="sidebar__heading">Catalog &amp; Inventory</span>
          <button
            type="button"
            className="icon-btn"
            onClick={onCloseMobile}
            aria-label="Close catalog drawer"
          >
            <X size={16} />
          </button>
        </div>
      )}
      {/* Return-to-Inventory Drag Overlay */}
      {isInventoryDropHover && (
        <div className="sidebar__drop-overlay">
          <div className="sidebar__drop-card">
            <BookOpen size={22} />
            <span>Drop to return book to inventory</span>
          </div>
        </div>
      )}

      {/* Add / Edit Book Form */}
      <div className="sidebar__section sidebar__form-card">
        <div className="sidebar__section-header">
          <h2 className="sidebar__heading">
            {editingBook ? 'Edit Book' : 'Add Book'}
          </h2>
          {editingBook && (
            <button
              type="button"
              className="btn btn--ghost btn--xs"
              onClick={() => {
                onCancelEdit();
                resetForm();
              }}
            >
              <X size={13} />
              <span>Cancel</span>
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="book-form">
          <div className="form-field">
            <label htmlFor="book-title">Title</label>
            <input
              id="book-title"
              type="text"
              placeholder="e.g. Invisible Cities"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={BOOK_LIMITS.titleMaxLength}
            />
          </div>

          <div className="form-field">
            <label htmlFor="book-hex">Spine Color &amp; Contrast Preview</label>
            <div className="color-input-row">
              <label className="color-picker-wrap" title="Pick spine color">
                <input
                  type="color"
                  value={color}
                  onChange={(e) => handleColorPickerChange(e.target.value)}
                  aria-label="Color picker"
                />
                <span
                  className="color-picker-swatch"
                  style={{ backgroundColor: color }}
                />
              </label>

              <input
                id="book-hex"
                type="text"
                className="mono hex-input"
                value={hexInput}
                onChange={(e) => handleHexInputChange(e.target.value)}
                onBlur={handleHexInputBlur}
                placeholder="#3A4E8C"
                maxLength={7}
              />

              <div
                className="spine-live-preview"
                style={{
                  backgroundColor: renderedPreviewColor,
                  color: previewTextColor,
                }}
                title={`Auto-computed contrast text: ${
                  previewTextColor === '#121316' ? 'Black' : 'White'
                }`}
              >
                <span>{title.trim() || 'Spine Text'}</span>
              </div>
            </div>

            <div className="color-presets">
              {BOOK_COLOR_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`color-preset-dot ${
                    color.toUpperCase() === preset ? 'active' : ''
                  }`}
                  style={{ backgroundColor: preset }}
                  onClick={() => handleColorPickerChange(preset)}
                  title={preset}
                  aria-label={`Select color ${preset}`}
                />
              ))}
            </div>
          </div>

          <div className="form-dims-grid">
            <div className="form-field">
              <label htmlFor="book-height">Height (cm)</label>
              <input
                id="book-height"
                type="number"
                className="mono"
                step="0.1"
                min={BOOK_LIMITS.heightMinCm}
                max={BOOK_LIMITS.heightMaxCm}
                value={height}
                onChange={(e) => setHeight(e.target.value)}
                title="Standing height of the book"
              />
            </div>

            <div className="form-field">
              <label htmlFor="book-width">Width (cm)</label>
              <input
                id="book-width"
                type="number"
                className="mono"
                step="0.1"
                min={BOOK_LIMITS.widthMinCm}
                max={BOOK_LIMITS.widthMaxCm}
                value={width}
                onChange={(e) => setWidth(e.target.value)}
                title="Spine thickness"
              />
            </div>

            <div className="form-field">
              <label htmlFor="book-depth">Depth (cm)</label>
              <input
                id="book-depth"
                type="number"
                className="mono"
                step="0.1"
                min={BOOK_LIMITS.depthMinCm}
                max={BOOK_LIMITS.depthMaxCm}
                value={depth}
                onChange={(e) => setDepth(e.target.value)}
                title="Front-to-back cover depth"
              />
            </div>
          </div>

          {formError && <p className="form-error">{formError}</p>}

          <button type="submit" className="btn btn--primary btn--full">
            {editingBook ? (
              <>
                <Pencil size={14} />
                <span>Save Book Changes</span>
              </>
            ) : (
              <>
                <Plus size={15} />
                <span>Add to Inventory</span>
              </>
            )}
          </button>
        </form>
      </div>

      {/* Unplaced Books / Catalog List */}
      <div className="sidebar__section sidebar__inventory">
        <div className="inventory-tabs">
          <button
            type="button"
            className={`inventory-tab ${activeTab === 'unplaced' ? 'active' : ''}`}
            onClick={() => setActiveTab('unplaced')}
          >
            Unplaced <span className="tab-count mono">{unplacedBooks.length}</span>
          </button>
          <button
            type="button"
            className={`inventory-tab ${activeTab === 'all' ? 'active' : ''}`}
            onClick={() => setActiveTab('all')}
          >
            All Books <span className="tab-count mono">{books.length}</span>
          </button>
        </div>

        {books.length > 4 && (
          <div className="inventory-search">
            <Search size={13} />
            <input
              type="text"
              placeholder="Filter catalog..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
        )}

        <div className="inventory-list">
          {filteredBooks.length === 0 ? (
            <div className="inventory-empty">
              {activeTab === 'unplaced' ? (
                <>
                  <BookOpen size={20} />
                  <p>All books are placed on shelves.</p>
                  <span>Add a book above or drag one off a shelf here.</span>
                </>
              ) : (
                <p>No matching books found.</p>
              )}
            </div>
          ) : (
            filteredBooks.map((book) => {
              const placement = placementByBookId.get(book.id);
              const isPlaced = Boolean(placement);
              const isSelected = selectedBookId === book.id;
              const isEditing = editingBook?.id === book.id;
              const renderedSpineColor = getRenderedSpineColor(book.color);
              const textColor = getContrastTextColor(renderedSpineColor);

              return (
                <div
                  key={book.id}
                  className={`inventory-item ${
                    !isPlaced ? 'inventory-item--draggable' : ''
                  } ${isSelected ? 'inventory-item--selected' : ''} ${
                    isEditing ? 'inventory-item--editing' : ''
                  }`}
                  onPointerDown={(e) => {
                    // Ignore clicks on action buttons
                    if ((e.target as HTMLElement).closest('button')) return;
                    if (!isPlaced) {
                      onInventoryPointerDown(e, book);
                    } else {
                      onSelectBook(book.id);
                    }
                  }}
                  title={
                    isPlaced
                      ? `Placed on ${shelfNameById.get(placement!.shelfId) ?? 'shelf'} — click to highlight`
                      : 'Drag onto any shelf (press R while dragging to rotate)'
                  }
                >
                  <div className="inventory-item__drag">
                    {!isPlaced ? (
                      <GripVertical size={14} />
                    ) : (
                      <span className="placed-dot" title="Placed on shelf" />
                    )}
                  </div>

                  {/* Mini proportional spine badge */}
                  <div
                    className="inventory-item__spine"
                    style={{
                      backgroundColor: renderedSpineColor,
                      color: textColor,
                      width: `${Math.max(10, Math.min(24, Math.round(book.width * 3.5)))}px`,
                    }}
                  />

                  <div className="inventory-item__meta">
                    <div className="inventory-item__title">{book.title}</div>
                    <div className="inventory-item__dims mono">
                      {formatCm(book.height)} × {formatCm(book.width)} ×{' '}
                      {formatCm(book.depth)} cm
                    </div>
                    {isPlaced && (
                      <div className="inventory-item__shelf-tag">
                        {shelfNameById.get(placement!.shelfId)} ·{' '}
                        {placement!.orientation === 'vertical' ? 'Standing' : 'Flat'}
                      </div>
                    )}
                  </div>

                  <div className="inventory-item__actions">
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onStartEditBook(book);
                      }}
                      title="Edit book"
                      aria-label={`Edit ${book.title}`}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDuplicateBook(book);
                      }}
                      title="Duplicate book"
                      aria-label={`Duplicate ${book.title}`}
                    >
                      <Copy size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn icon-btn--danger"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteBook(book.id);
                      }}
                      title="Delete book"
                      aria-label={`Delete ${book.title}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </aside>
  );
});
