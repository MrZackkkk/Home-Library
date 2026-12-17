// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Book, BookNote, LibraryState, Placement, Shelf } from '../src/types';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const apiMocks = vi.hoisted(() => ({
  fetchLibraryWithMeta: vi.fn(),
  fetchAuthStatus: vi.fn(),
  createAdminBook: vi.fn(),
  updateAdminBook: vi.fn(),
  deleteAdminBook: vi.fn(),
  setAdminBookPlacement: vi.fn(),
  replaceAdminShelfPlacements: vi.fn(),
  updateAdminShelves: vi.fn(),
  fetchAdminExportJson: vi.fn(),
  importAdminBackup: vi.fn(),
  logoutAdmin: vi.fn(),
  updateBookReading: vi.fn(),
  updateBookLoan: vi.fn(),
  createBookNote: vi.fn(),
  updateBookNote: vi.fn(),
  deleteBookNote: vi.fn(),
}));

vi.mock('../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/client')>();
  return {
    ...actual,
    ...apiMocks,
  };
});

import { ApiError } from '../src/api/client';
import { BookDetailDrawer } from '../src/components/BookDetailDrawer';
import { EditShelvesModal } from '../src/components/EditShelvesModal';
import { FitCheckModal } from '../src/components/FitCheckModal';
import { ReaderFilterBar } from '../src/components/ReaderFilterBar';
import { BookSpine, ShelfCard } from '../src/components/ShelfCard';
import { DEFAULT_SHELVES, getContrastTextColor } from '../src/engine/defaults';
import { computeShelfStats, getPlacedBookRects } from '../src/engine/physics';
import { getRenderedSpineColor } from '../src/engine/spineColor';
import { computeAutoScale, useLibraryWorkspace } from '../src/hooks/useLibraryWorkspace';
import { LibraryWorkspace } from '../src/pages/LibraryWorkspace';

const SAMPLE_SHELF: Shelf = {
  id: 'wall-shelf',
  name: 'Wall Shelf',
  subtitle: 'Rectangular',
  type: 'rect',
  width: 45,
  height: 25,
  depth: 20,
};

const SECOND_SHELF: Shelf = {
  id: 'niche-a',
  name: 'Niche A',
  subtitle: 'Tall Left',
  type: 'l-shape',
  tallSide: 'left',
  totalWidth: 34.4,
  tallWidth: 17,
  tallHeight: 27.4,
  lowHeight: 17.8,
  depth: 22,
};

const SAMPLE_BOOK: Book = {
  id: 'book-1',
  title: 'Invisible Cities',
  color: '#2D6A74',
  height: 20,
  width: 2.5,
  depth: 14,
  reading_status: 'reading',
  started_at: '2026-12-01',
  finished_at: null,
};

const SAMPLE_PLACEMENT: Placement = {
  bookId: 'book-1',
  shelfId: 'wall-shelf',
  x: 2,
  y: 0,
  orientation: 'vertical',
};

const SAMPLE_NOTES: BookNote[] = [
  {
    id: 'note-1',
    book_id: 'book-1',
    type: 'quote',
    content: 'Cities, like dreams, are made of desires and fears.',
    page_number: '44',
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:00:00.000Z',
  },
];

async function flushPromises(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value'
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('Unified Workspace Hook & Refactored UI Components', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  function mountWorkspace(initialLibrary: LibraryState) {
    apiMocks.fetchLibraryWithMeta.mockResolvedValue({
      library: initialLibrary,
      fromOfflineCache: false,
    });
    apiMocks.fetchAuthStatus.mockResolvedValue({
      authenticated: true,
      protectUserWrites: true,
      publicPrivateFields: false,
      adminPasswordConfigured: true,
    });

    let latest!: ReturnType<typeof useLibraryWorkspace>;
    const toasts: { text: string; tone?: string }[] = [];

    function Harness() {
      latest = useLibraryWorkspace({
        showToast: (text, tone) => toasts.push({ text, tone }),
      });
      return null;
    }

    act(() => {
      root.render(
        <React.StrictMode>
          <Harness />
        </React.StrictMode>
      );
    });

    return {
      get ws() {
        return latest;
      },
      toasts,
    };
  }

  it('1. useLibraryWorkspace undo/redo fires server mutations once under StrictMode without revision or affectedShelves', async () => {
    const initial: LibraryState = {
      version: 2,
      privateFieldsHidden: false,
      shelves: [SAMPLE_SHELF],
      books: [SAMPLE_BOOK],
      placements: [SAMPLE_PLACEMENT],
      notes: SAMPLE_NOTES,
    };

    const h = mountWorkspace(initial);
    await flushPromises();
    expect(h.ws.loadState).toBe('ready');

    const moved: Placement = { ...SAMPLE_PLACEMENT, x: 14 };
    const afterMove: LibraryState = { ...initial, placements: [moved] };

    apiMocks.setAdminBookPlacement.mockResolvedValueOnce({
      ok: true,
      placements: [moved],
      evictedBookIds: [],
      library: afterMove,
    });

    act(() => {
      h.ws.placeBook('book-1', moved, 'wall-shelf');
    });
    await flushPromises();

    // Verify client sent only (bookId, placement) — no baseRevision or affectedShelves
    expect(apiMocks.setAdminBookPlacement).toHaveBeenCalledTimes(1);
    expect(apiMocks.setAdminBookPlacement).toHaveBeenCalledWith('book-1', moved);
    expect(h.ws.placements[0].x).toBe(14);
    expect(h.ws.canUndo).toBe(true);

    // Undo under StrictMode calls server exactly once
    apiMocks.setAdminBookPlacement.mockResolvedValueOnce({
      ok: true,
      placements: [SAMPLE_PLACEMENT],
      evictedBookIds: [],
      library: initial,
    });

    act(() => {
      h.ws.undo();
    });
    await flushPromises();

    expect(apiMocks.setAdminBookPlacement).toHaveBeenCalledTimes(2);
    expect(apiMocks.setAdminBookPlacement).toHaveBeenLastCalledWith('book-1', SAMPLE_PLACEMENT);
    expect(h.ws.placements[0].x).toBe(2);
    expect(h.ws.canUndo).toBe(false);
    expect(h.ws.canRedo).toBe(true);

    // Redo under StrictMode calls server exactly once
    apiMocks.setAdminBookPlacement.mockResolvedValueOnce({
      ok: true,
      placements: [moved],
      evictedBookIds: [],
      library: afterMove,
    });

    act(() => {
      h.ws.redo();
    });
    await flushPromises();

    expect(apiMocks.setAdminBookPlacement).toHaveBeenCalledTimes(3);
    expect(h.ws.placements[0].x).toBe(14);
  });

  it('2. useLibraryWorkspace rolls back optimistic placement cleanly when server rejects mutation', async () => {
    const initial: LibraryState = {
      version: 2,
      privateFieldsHidden: false,
      shelves: [SAMPLE_SHELF],
      books: [SAMPLE_BOOK],
      placements: [SAMPLE_PLACEMENT],
      notes: [],
    };

    const h = mountWorkspace(initial);
    await flushPromises();

    let rejectReq!: (err: unknown) => void;
    apiMocks.setAdminBookPlacement.mockImplementationOnce(
      () =>
        new Promise((_res, rej) => {
          rejectReq = rej;
        })
    );

    act(() => {
      h.ws.placeBook('book-1', { ...SAMPLE_PLACEMENT, x: 18 }, 'wall-shelf');
    });

    // Optimistically updated immediately
    expect(h.ws.placements[0].x).toBe(18);
    await flushPromises(2);

    act(() => {
      rejectReq(new ApiError('Overlaps another book', 400));
    });
    await flushPromises();

    // Rolled back cleanly to server-confirmed x=2
    expect(h.ws.placements[0].x).toBe(2);
    expect(h.toasts.some((t) => t.tone === 'error')).toBe(true);
  });

  it('3. BookDetailDrawer uses two tabs, shows Edit Book when authenticated, and debounces date saves', async () => {
    vi.useFakeTimers();
    const onBookUpdated = vi.fn();
    const onEditBook = vi.fn();
    const onClose = vi.fn();

    apiMocks.updateBookReading.mockResolvedValue({
      ...SAMPLE_BOOK,
      started_at: '2026-12-05',
    });

    act(() => {
      root.render(
        <BookDetailDrawer
          book={SAMPLE_BOOK}
          placement={SAMPLE_PLACEMENT}
          shelf={SAMPLE_SHELF}
          notes={SAMPLE_NOTES}
          authenticated={true}
          writesLocked={false}
          onOpenSignIn={vi.fn()}
          onEditBook={onEditBook}
          onBookUpdated={onBookUpdated}
          onNoteCreated={vi.fn()}
          onNoteUpdated={vi.fn()}
          onNoteDeleted={vi.fn()}
          onLocateOnShelf={vi.fn()}
          onClose={onClose}
        />
      );
    });

    // Tabs exist: Status & Loans (active) and Notes
    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(['Status & Loans', 'Notes1']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');

    // No lock barrier when authenticated; Edit Book trigger is visible
    expect(container.textContent).not.toContain('Admin password');
    const editBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Edit Book')
    );
    expect(editBtn).toBeDefined();

    // Change started date multiple times rapidly -> should NOT fire immediately on each change
    const dateInputs = container.querySelectorAll<HTMLInputElement>('input[type="date"]');
    expect(dateInputs.length).toBeGreaterThanOrEqual(2);

    act(() => {
      setInputValue(dateInputs[0], '2026-12-03');
    });
    act(() => {
      setInputValue(dateInputs[0], '2026-12-04');
    });
    act(() => {
      setInputValue(dateInputs[0], '2026-12-05');
    });

    expect(apiMocks.updateBookReading).toHaveBeenCalledTimes(0);

    // Advance past debounce -> fires exactly ONCE with final value
    await act(async () => {
      vi.advanceTimersByTime(650);
      await Promise.resolve();
    });

    expect(apiMocks.updateBookReading).toHaveBeenCalledTimes(1);
    expect(apiMocks.updateBookReading).toHaveBeenCalledWith('book-1', {
      reading_status: 'reading',
      started_at: '2026-12-05',
      finished_at: null,
    });

    // Switch to Notes tab and verify note content renders
    act(() => {
      tabs[1].click();
    });
    expect(container.textContent).toContain('Cities, like dreams');
  });

  it('4. EditShelvesModal uses string-backed state, supports add/remove with placed-book warning, validates on submit, and closes on Escape', () => {
    const onSave = vi.fn();
    const onClose = vi.fn();

    act(() => {
      root.render(
        <EditShelvesModal
          shelves={[SAMPLE_SHELF, SECOND_SHELF]}
          placements={[SAMPLE_PLACEMENT]}
          onSave={onSave}
          onClose={onClose}
        />
      );
    });

    // No hardcoded "all three shelves" copy
    expect(container.textContent?.toLowerCase()).not.toContain('all three shelves');

    // Clearing a numeric field leaves it empty ("") instead of snapping to 0
    const numberInputs = container.querySelectorAll<HTMLInputElement>('input[type="number"]');
    act(() => {
      setInputValue(numberInputs[0], '');
    });
    expect(numberInputs[0].value).toBe('');

    // Submitting with empty field shows validation error and does not call onSave
    const form = container.querySelector('form')!;
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onSave).not.toHaveBeenCalled();
    expect(container.querySelector('.form-error')?.textContent).toMatch(/width must be between/i);

    // Restore valid width, add a new rectangular shelf, and verify removing Wall Shelf warns about placed book
    act(() => {
      setInputValue(numberInputs[0], '50');
    });

    const addRectBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Add Rectangular Shelf')
    )!;
    act(() => {
      addRectBtn.click();
    });
    expect(container.querySelectorAll('.shelf-edit-group')).toHaveLength(3);

    const removeWallBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove Wall Shelf"]'
    )!;
    act(() => {
      removeWallBtn.click();
    });
    expect(container.textContent).toMatch(/returns 1 book to unplaced inventory/i);

    // Confirm remove
    const confirmRemoveBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Remove Shelf'
    )!;
    act(() => {
      confirmRemoveBtn.click();
    });
    expect(container.querySelectorAll('.shelf-edit-group')).toHaveLength(2);

    // Submit saves the 2 remaining shelves
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).toHaveLength(2);

    // Escape closes modal
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('5. FitCheckModal validates string inputs against BOOK_LIMITS on submit and closes on Escape', () => {
    const onClose = vi.fn();

    act(() => {
      root.render(
        <FitCheckModal
          shelves={[SAMPLE_SHELF]}
          placements={[SAMPLE_PLACEMENT]}
          bookMap={new Map([[SAMPLE_BOOK.id, SAMPLE_BOOK]])}
          onClose={onClose}
        />
      );
    });

    const inputs = container.querySelectorAll<HTMLInputElement>('input[type="number"]');
    expect(inputs).toHaveLength(3);
    // Max attributes come from BOOK_LIMITS (120, 60, 100), not hardcoded (80, 40, 60)
    expect(inputs[0].max).toBe('120');
    expect(inputs[1].max).toBe('60');
    expect(inputs[2].max).toBe('100');

    // Clear input -> stays empty, not 0
    act(() => {
      setInputValue(inputs[0], '');
    });
    expect(inputs[0].value).toBe('');

    const form = container.querySelector('form')!;
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('.form-error')?.textContent).toMatch(/120 cm/);

    // Height 95cm (> old hardcoded 80, <= BOOK_LIMITS.heightMaxCm 120) validates cleanly on submit
    act(() => {
      setInputValue(inputs[0], '95');
    });
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('.form-error')).toBeNull();

    // Escape closes modal
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('6. getRenderedSpineColor gently normalizes neon saturation and extreme luminance without mutating inputs', () => {
    const hexSaturation = (hex: string): number => {
      const r = parseInt(hex.slice(1, 3), 16) / 255;
      const g = parseInt(hex.slice(3, 5), 16) / 255;
      const b = parseInt(hex.slice(5, 7), 16) / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const d = max - min;
      if (d === 0) return 0;
      const l = (max + min) / 2;
      return d / (1 - Math.abs(2 * l - 1));
    };

    const hexLightness = (hex: string): number => {
      const r = parseInt(hex.slice(1, 3), 16) / 255;
      const g = parseInt(hex.slice(3, 5), 16) / 255;
      const b = parseInt(hex.slice(5, 7), 16) / 255;
      return (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
    };

    // Neon magenta, cyan, and teal get noticeably toned down in saturation
    for (const neon of ['#D10961', '#01B0C1', '#0BAFA6']) {
      const rendered = getRenderedSpineColor(neon);
      expect(rendered).toMatch(/^#[0-9A-F]{6}$/);
      expect(hexSaturation(rendered)).toBeLessThan(hexSaturation(neon) - 0.25);
    }

    // Pure white gets softened to matte paper luminance
    const renderedWhite = getRenderedSpineColor('#FFFFFF');
    expect(hexLightness(renderedWhite)).toBeLessThan(0.9);
    expect(hexLightness(renderedWhite)).toBeGreaterThan(0.78);

    // Pitch-dark spine stays gently lifted above the recessed niche
    const renderedDark = getRenderedSpineColor('#141B14');
    expect(hexLightness(renderedDark)).toBeGreaterThan(0.13);

    // Already muted slate teal stays nearly unchanged
    expect(getRenderedSpineColor('#4A6B4E')).toBe('#4A6B4E');
  });

  it('7. ShelfCard hides CAD telemetry by default, reveals measurements on toggle, enforces readable spine font floor, and renders reading + finished markers', () => {
    const thinFinishedBook: Book = {
      id: 'book-thin',
      title: 'Бели нощи',
      color: '#534F4E',
      height: 21.4,
      width: 0.8,
      depth: 14.5,
      reading_status: 'finished',
    };
    const readingBook: Book = {
      id: 'book-reading',
      title: 'Времеубежище',
      color: '#1597D1',
      height: 20.6,
      width: 3.4,
      depth: 13.5,
      reading_status: 'reading',
    };
    const placements: Placement[] = [
      { bookId: thinFinishedBook.id, shelfId: SECOND_SHELF.id, x: 0, y: 0, orientation: 'vertical' },
      { bookId: readingBook.id, shelfId: SECOND_SHELF.id, x: 1, y: 0, orientation: 'vertical' },
    ];
    const bookMap = new Map<string, Book>([
      [thinFinishedBook.id, thinFinishedBook],
      [readingBook.id, readingBook],
    ]);
    const placedBooks = getPlacedBookRects(SECOND_SHELF.id, placements, bookMap);
    const stats = computeShelfStats(SECOND_SHELF, placements, bookMap);

    // Default clean bookshelf view (showMeasurements = false)
    act(() => {
      root.render(
        <ShelfCard
          shelf={SECOND_SHELF}
          placedBooks={placedBooks}
          stats={stats}
          pxPerCm={14}
          editMode={false}
          showMeasurements={false}
          layoutSpan="half"
          selectedBookId={null}
          onSelectBook={vi.fn()}
        />
      );
    });

    expect(container.querySelector('.ruler-vertical')).toBeNull();
    expect(container.querySelector('.ruler-horizontal')).toBeNull();
    expect(container.querySelector('.shelf-stats')).toBeNull();
    expect(container.querySelector('.l-cutout')).toBeNull();
    expect(container.textContent).not.toContain('BLOCKED');
    expect(container.textContent).not.toContain('Free floor');
    expect(container.querySelector('.shelf-card--half-row')).not.toBeNull();

    // Thin book title enforces >= 11px minimum readable floor
    const titles = Array.from(container.querySelectorAll<HTMLElement>('.placed-book__title'));
    expect(titles.length).toBe(2);
    for (const t of titles) {
      expect(parseInt(t.style.fontSize, 10)).toBeGreaterThanOrEqual(11);
    }

    // Both Reading and Finished status markers are rendered on spines
    expect(container.querySelector('[data-status-marker="reading"]')).not.toBeNull();
    expect(container.querySelector('[data-status-marker="finished"]')).not.toBeNull();

    // Toggling Measurements ON reveals rulers, clearance metrics, and grid without any BLOCKED box
    act(() => {
      root.render(
        <ShelfCard
          shelf={SECOND_SHELF}
          placedBooks={placedBooks}
          stats={stats}
          pxPerCm={14}
          editMode={false}
          showMeasurements={true}
          layoutSpan="half"
          selectedBookId={null}
          onSelectBook={vi.fn()}
        />
      );
    });

    expect(container.querySelector('.ruler-vertical')).not.toBeNull();
    expect(container.querySelector('.ruler-horizontal')).not.toBeNull();
    expect(container.querySelector('.shelf-stats')).not.toBeNull();
    expect(container.textContent).toContain('Free floor');
    expect(container.textContent).not.toContain('BLOCKED');
  });

  it('8. ReaderFilterBar consolidates controls into one toolbar without privacy banner or shelf-filter row and includes status legend glyphs', () => {
    const onToggleMeasurements = vi.fn();

    act(() => {
      root.render(
        <ReaderFilterBar
          view="shelves"
          onChangeView={vi.fn()}
          searchQuery=""
          onSearchChange={vi.fn()}
          statusFilter="all"
          onStatusChange={vi.fn()}
          onlyHasNotes={false}
          onToggleHasNotes={vi.fn()}
          onlyLoaned={false}
          onToggleLoaned={vi.fn()}
          hasActiveFilters={false}
          onClearAll={vi.fn()}
          showMeasurements={false}
          onToggleMeasurements={onToggleMeasurements}
          filteredCount={35}
          readingCount={4}
          finishedCount={8}
          loanedCount={0}
          privateFieldsHidden={true}
        />
      );
    });

    expect(container.querySelector('.reader-privacy-banner')).toBeNull();
    expect(container.textContent).not.toContain('All Shelves');
    expect(container.textContent).not.toContain('Private notes and loans');
    expect(container.querySelector('.reader-toolbar')).not.toBeNull();
    expect(container.querySelector('.filter-chip--reading .status-glyph--reading')).not.toBeNull();
    expect(container.querySelector('.filter-chip--finished .status-glyph--finished')).not.toBeNull();

    const measBtn = container.querySelector<HTMLButtonElement>('.measurements-toggle')!;
    expect(measBtn).not.toBeNull();
    expect(measBtn.getAttribute('aria-pressed')).toBe('false');
    act(() => {
      measBtn.click();
    });
    expect(onToggleMeasurements).toHaveBeenCalledTimes(1);
  });

  it('9. LibraryWorkspace preserves unified cm-to-px scale across wide/laptop/mobile viewports, toggles Measurements, and preserves inspect/drawer interactions', async () => {
    // Verify responsive auto-scale math across wide desktop, laptop, and mobile viewports
    expect(computeAutoScale(DEFAULT_SHELVES, undefined, { viewportWidth: 1440 })).toBe(14);
    expect(computeAutoScale(DEFAULT_SHELVES, undefined, { viewportWidth: 1280 })).toBe(14);
    expect(computeAutoScale(DEFAULT_SHELVES, undefined, { viewportWidth: 1024 })).toBe(12);
    expect(computeAutoScale(DEFAULT_SHELVES, undefined, { viewportWidth: 390 })).toBe(8);

    const books: Book[] = [
      {
        id: 'b-wall-1',
        title: 'Времеубежище',
        color: '#1597D1',
        height: 20.6,
        width: 3.4,
        depth: 13.5,
        reading_status: 'reading',
      },
      {
        id: 'b-niche-a-1',
        title: 'Фермата на животните',
        color: '#2E2C54',
        height: 20.0,
        width: 1.0,
        depth: 13.1,
        reading_status: 'finished',
      },
      {
        id: 'b-niche-b-1',
        title: 'Бели нощи',
        color: '#534F4E',
        height: 21.4,
        width: 0.8,
        depth: 14.5,
        reading_status: 'finished',
      },
    ];
    const placements: Placement[] = [
      { bookId: 'b-wall-1', shelfId: 'wall-shelf', x: 0, y: 0, orientation: 'vertical' },
      { bookId: 'b-niche-a-1', shelfId: 'niche-a', x: 0, y: 0, orientation: 'vertical' },
      { bookId: 'b-niche-b-1', shelfId: 'niche-b', x: 20, y: 0, orientation: 'vertical' },
    ];

    apiMocks.fetchLibraryWithMeta.mockResolvedValue({
      library: {
        version: 2,
        privateFieldsHidden: true,
        shelves: DEFAULT_SHELVES,
        books,
        placements,
        notes: [],
      },
      fromOfflineCache: false,
    });
    apiMocks.fetchAuthStatus.mockResolvedValue({
      authenticated: false,
      protectUserWrites: true,
      publicPrivateFields: false,
      adminPasswordConfigured: true,
    });

    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });

    act(() => {
      root.render(<LibraryWorkspace />);
    });
    await flushPromises();

    // Wall Shelf spans full row; niche-a and niche-b sit in half-row columns
    const wallCard = container.querySelector('[data-shelf-id="wall-shelf"]')!;
    const nicheACard = container.querySelector('[data-shelf-id="niche-a"]')!;
    const nicheBCard = container.querySelector('[data-shelf-id="niche-b"]')!;
    expect(wallCard.classList.contains('shelf-card--full-row')).toBe(true);
    expect(nicheACard.classList.contains('shelf-card--half-row')).toBe(true);
    expect(nicheBCard.classList.contains('shelf-card--half-row')).toBe(true);

    // Unified physical scale across all three shelves (exact 14 px/cm at 1440px)
    const wallInterior = wallCard.querySelector<HTMLElement>('.shelf-interior')!;
    const nicheAInterior = nicheACard.querySelector<HTMLElement>('.shelf-interior')!;
    const nicheBInterior = nicheBCard.querySelector<HTMLElement>('.shelf-interior')!;
    expect(parseFloat(wallInterior.style.width) / 45).toBeCloseTo(14, 3);
    expect(parseFloat(nicheAInterior.style.width) / 34.4).toBeCloseTo(14, 3);
    expect(parseFloat(nicheBInterior.style.width) / 34.4).toBeCloseTo(14, 3);

    // Default browse mode hides zoom readout, rulers, clearance stats, privacy banner, shelf pills, BLOCKED boxes
    expect(container.querySelector('.topbar__zoom')).toBeNull();
    expect(container.querySelector('.ruler-vertical')).toBeNull();
    expect(container.querySelector('.shelf-stats')).toBeNull();
    expect(container.querySelector('.reader-privacy-banner')).toBeNull();
    expect(container.textContent).not.toContain('BLOCKED');

    // Toggle Measurements ON -> reveals zoom readout, rulers, and clearance stats while preserving shared scale
    const measToggle = container.querySelector<HTMLButtonElement>('.measurements-toggle')!;
    act(() => {
      measToggle.click();
    });
    expect(container.querySelector('.topbar__zoom')).not.toBeNull();
    expect(container.querySelectorAll('.ruler-vertical--left')).toHaveLength(3);
    expect(container.querySelectorAll('.shelf-stats')).toHaveLength(3);
    expect(parseFloat(wallInterior.style.width) / 45).toBeCloseTo(14, 3);

    // Toggle Measurements back OFF
    act(() => {
      measToggle.click();
    });
    expect(container.querySelector('.topbar__zoom')).toBeNull();
    expect(container.querySelector('.ruler-vertical')).toBeNull();

    // Click a book spine -> opens BookInspectBar, then click Details -> opens BookDetailDrawer
    const farmBookBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.placed-book')
    ).find((b) => b.getAttribute('aria-label')?.includes('Фермата на животните'))!;
    expect(farmBookBtn).toBeDefined();
    act(() => {
      farmBookBtn.click();
    });
    expect(container.querySelector('.selection-bar')?.textContent).toContain('Фермата на животните');

    const detailsBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.selection-bar button')
    ).find((b) => b.textContent?.includes('Details'))!;
    act(() => {
      detailsBtn.click();
    });
    expect(container.querySelector('.drawer-sheet')?.textContent).toContain('Фермата на животните');

    // Close drawer
    const closeDrawerBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Close drawer"]'
    )!;
    act(() => {
      closeDrawerBtn.click();
    });
    expect(container.querySelector('.drawer-sheet')).toBeNull();

    // Filter by Finished -> dims Reading book while keeping Finished books full opacity
    const finishedPill = container.querySelector<HTMLButtonElement>('.filter-chip--finished')!;
    act(() => {
      finishedPill.click();
    });
    const readingBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.placed-book')
    ).find((b) => b.getAttribute('aria-label')?.includes('Времеубежище'))!;
    expect(readingBtn.classList.contains('placed-book--dimmed')).toBe(true);
    expect(farmBookBtn.classList.contains('placed-book--dimmed')).toBe(false);
  });

  it('10. LibraryWorkspace isolates ShelfCard and BookSpine re-renders on selection, detail drawer toggle, and locate scrolling', async () => {
    const books: Book[] = [
      {
        id: 'b-wall-1',
        title: 'Wall Book',
        color: '#1597D1',
        height: 20,
        width: 3,
        depth: 13.5,
        reading_status: 'reading',
      },
      {
        id: 'b-niche-a-1',
        title: 'Niche A First',
        color: '#2E2C54',
        height: 20,
        width: 2.5,
        depth: 13.1,
        reading_status: 'finished',
      },
      {
        id: 'b-niche-a-2',
        title: 'Niche A Second',
        color: '#C85A32',
        height: 19,
        width: 2.5,
        depth: 13.1,
        reading_status: 'unread',
      },
      {
        id: 'b-niche-b-1',
        title: 'Niche B Book',
        color: '#534F4E',
        height: 21,
        width: 2.2,
        depth: 14.5,
        reading_status: 'finished',
      },
    ];
    const placements: Placement[] = [
      { bookId: 'b-wall-1', shelfId: 'wall-shelf', x: 0, y: 0, orientation: 'vertical' },
      { bookId: 'b-niche-a-1', shelfId: 'niche-a', x: 0, y: 0, orientation: 'vertical' },
      { bookId: 'b-niche-a-2', shelfId: 'niche-a', x: 3, y: 0, orientation: 'vertical' },
      { bookId: 'b-niche-b-1', shelfId: 'niche-b', x: 20, y: 0, orientation: 'vertical' },
    ];

    apiMocks.fetchLibraryWithMeta.mockResolvedValue({
      library: {
        version: 2,
        privateFieldsHidden: false,
        shelves: DEFAULT_SHELVES,
        books,
        placements,
        notes: [],
      },
      fromOfflineCache: false,
    });
    apiMocks.fetchAuthStatus.mockResolvedValue({
      authenticated: false,
      protectUserWrites: true,
      publicPrivateFields: false,
      adminPasswordConfigured: true,
    });

    const shelfRenderCounts = new Map<string, number>();
    const spineRenderCounts = new Map<string, number>();

    const shelfMemo = ShelfCard as unknown as { type: React.FC<Parameters<typeof ShelfCard>[0]> };
    const spineMemo = BookSpine as unknown as { type: React.FC<Parameters<typeof BookSpine>[0]> };
    const origShelfType = shelfMemo.type;
    const origSpineType = spineMemo.type;

    shelfMemo.type = (props) => {
      shelfRenderCounts.set(props.shelf.id, (shelfRenderCounts.get(props.shelf.id) ?? 0) + 1);
      return origShelfType(props);
    };
    spineMemo.type = (props) => {
      spineRenderCounts.set(
        props.rect.book.id,
        (spineRenderCounts.get(props.rect.book.id) ?? 0) + 1
      );
      return origSpineType(props);
    };

    try {
      act(() => {
        root.render(<LibraryWorkspace />);
      });
      await flushPromises();

      // Clear initial mount render counts
      shelfRenderCounts.clear();
      spineRenderCounts.clear();

      // 1) Selecting a book on niche-a should ONLY re-render niche-a and that specific BookSpine
      const nicheAFirstBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.placed-book')
      ).find((b) => b.getAttribute('aria-label')?.includes('Niche A First'))!;
      expect(nicheAFirstBtn).toBeDefined();

      act(() => {
        nicheAFirstBtn.click();
      });

      expect(shelfRenderCounts.get('wall-shelf') ?? 0).toBe(0);
      expect(shelfRenderCounts.get('niche-b') ?? 0).toBe(0);
      expect(shelfRenderCounts.get('niche-a') ?? 0).toBe(1);
      expect(spineRenderCounts.get('b-niche-a-1') ?? 0).toBe(1);
      expect(spineRenderCounts.get('b-niche-a-2') ?? 0).toBe(0);
      expect(spineRenderCounts.get('b-wall-1') ?? 0).toBe(0);
      expect(spineRenderCounts.get('b-niche-b-1') ?? 0).toBe(0);

      // 2) Toggling BookDetailDrawer open and closed must NOT re-render any ShelfCard or BookSpine
      shelfRenderCounts.clear();
      spineRenderCounts.clear();

      const detailsBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.selection-bar button')
      ).find((b) => b.textContent?.includes('Details'))!;
      act(() => {
        detailsBtn.click();
      });
      expect(container.querySelector('.drawer-sheet')?.textContent).toContain('Niche A First');
      expect(shelfRenderCounts.size).toBe(0);
      expect(spineRenderCounts.size).toBe(0);

      // Switch to Notes tab inside drawer, then close drawer -> still 0 ShelfCard renders
      const notesTab = container.querySelector<HTMLButtonElement>('#drawer-tab-notes')!;
      act(() => {
        notesTab.click();
      });
      expect(notesTab.getAttribute('aria-selected')).toBe('true');

      const closeDrawerBtn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Close drawer"]'
      )!;
      act(() => {
        closeDrawerBtn.click();
      });
      expect(container.querySelector('.drawer-sheet')).toBeNull();
      expect(shelfRenderCounts.size).toBe(0);
      expect(spineRenderCounts.size).toBe(0);

      // 3) Opening drawer on a different book initializes fresh drawer state via key={detailBook.id}
      const wallBookBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.placed-book')
      ).find((b) => b.getAttribute('aria-label')?.includes('Wall Book'))!;
      act(() => {
        wallBookBtn.click();
      });
      act(() => {
        wallBookBtn.click();
      });
      expect(container.querySelector('.drawer-sheet')?.textContent).toContain('Wall Book');
      expect(
        container.querySelector('#drawer-tab-status')?.getAttribute('aria-selected')
      ).toBe('true');

      // 4) Locate button in drawer scrolls both shelf card and book button via bookRef
      vi.useFakeTimers();
      const scrollSpy = vi.fn();
      wallBookBtn.scrollIntoView = scrollSpy;
      const wallCard = container.querySelector<HTMLElement>('[data-shelf-id="wall-shelf"]')!;
      const cardScrollSpy = vi.fn();
      wallCard.scrollIntoView = cardScrollSpy;

      const locateBtn = Array.from(
        container.querySelectorAll<HTMLButtonElement>('.drawer-sheet button')
      ).find((b) => b.textContent?.includes('Locate'))!;
      act(() => {
        locateBtn.click();
      });
      expect(cardScrollSpy).toHaveBeenCalledTimes(1);

      act(() => {
        vi.advanceTimersByTime(250);
      });
      expect(scrollSpy).toHaveBeenCalledTimes(1);
    } finally {
      shelfMemo.type = origShelfType;
      spineMemo.type = origSpineType;
    }
  });

  it('11. BookSpine registers bookRef on mount without render churn and color caches return consistent results', () => {
    const bookA: Book = { ...SAMPLE_BOOK, id: 'b-a', title: 'Book A' };
    const bookB: Book = { ...SAMPLE_BOOK, id: 'b-b', title: 'Book B', color: '#D9CFC1' };
    const placements: Placement[] = [
      { bookId: 'b-a', shelfId: SAMPLE_SHELF.id, x: 0, y: 0, orientation: 'vertical' },
      { bookId: 'b-b', shelfId: SAMPLE_SHELF.id, x: 4, y: 0, orientation: 'vertical' },
    ];
    const bookMap = new Map<string, Book>([
      ['b-a', bookA],
      ['b-b', bookB],
    ]);
    const placedBooks = getPlacedBookRects(SAMPLE_SHELF.id, placements, bookMap);
    const stats = computeShelfStats(SAMPLE_SHELF, placements, bookMap);
    const bookRef = vi.fn();
    const onSelectBook = vi.fn();

    act(() => {
      root.render(
        <ShelfCard
          shelf={SAMPLE_SHELF}
          placedBooks={placedBooks}
          stats={stats}
          pxPerCm={14}
          editMode={false}
          selectedBookId={null}
          bookRef={bookRef}
          onSelectBook={onSelectBook}
        />
      );
    });

    // Called once per book on mount with actual HTMLButtonElement
    expect(bookRef).toHaveBeenCalledTimes(2);
    expect(bookRef).toHaveBeenCalledWith('b-a', expect.any(HTMLButtonElement));
    expect(bookRef).toHaveBeenCalledWith('b-b', expect.any(HTMLButtonElement));

    bookRef.mockClear();

    // Selecting a book re-renders ShelfCard and affected BookSpine, but bookRef must NOT churn
    act(() => {
      root.render(
        <ShelfCard
          shelf={SAMPLE_SHELF}
          placedBooks={placedBooks}
          stats={stats}
          pxPerCm={14}
          editMode={false}
          selectedBookId="b-a"
          bookRef={bookRef}
          onSelectBook={onSelectBook}
        />
      );
    });
    expect(bookRef).not.toHaveBeenCalled();

    // Unmounting clears both refs cleanly
    act(() => {
      root.render(<div />);
    });
    expect(bookRef).toHaveBeenCalledTimes(2);
    expect(bookRef).toHaveBeenCalledWith('b-a', null);
    expect(bookRef).toHaveBeenCalledWith('b-b', null);

    // Color caches produce identical results across repeated calls
    expect(getRenderedSpineColor('#D10961')).toBe(getRenderedSpineColor('#D10961'));
    expect(getRenderedSpineColor('invalid')).toBe('#3A4E8C');
    expect(getContrastTextColor('#D9CFC1')).toBe('#121316');
    expect(getContrastTextColor('#D9CFC1')).toBe('#121316');
    expect(getContrastTextColor('#2D6A74')).toBe('#F7F8FA');
    expect(getContrastTextColor('#2D6A74')).toBe('#F7F8FA');
  });
});
