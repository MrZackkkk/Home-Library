// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Book, BookNote, LibraryState, Placement } from '../src/types';

// Enable React 18 act() environment flag
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const apiMocks = vi.hoisted(() => ({
  fetchLibrary: vi.fn(),
  createAdminBook: vi.fn(),
  updateAdminBook: vi.fn(),
  softDeleteAdminBook: vi.fn(),
  restoreAdminBook: vi.fn(),
  setAdminBookPlacement: vi.fn(),
  replaceAdminShelfPlacements: vi.fn(),
  updateAdminShelves: vi.fn(),
  fetchAdminExportJson: vi.fn(),
  importAdminBackup: vi.fn(),
  purgeAdminBook: vi.fn(),
}));

vi.mock('../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/client')>();
  return {
    ...actual,
    ...apiMocks,
  };
});

import { ApiError } from '../src/api/client';
import { useAdminStudio } from '../src/hooks/useAdminStudio';

const SAMPLE_SHELF = {
  id: 'wall-shelf',
  name: 'Wall Shelf',
  subtitle: 'Rectangular',
  type: 'rect' as const,
  width: 45,
  height: 25,
  depth: 20,
};

const SAMPLE_BOOK: Book = {
  id: 'book-1',
  title: 'Invisible Cities',
  color: '#2D6A74',
  height: 20,
  width: 2.5,
  depth: 14,
  reading_status: 'reading',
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
  {
    id: 'note-2',
    book_id: 'book-1',
    type: 'thought',
    content: 'Re-read chapter 5.',
    page_number: null,
    created_at: '2026-12-02T10:00:00.000Z',
    updated_at: '2026-12-02T10:00:00.000Z',
  },
];

async function flushPromises(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('useAdminStudio under React.StrictMode', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  function mountStudio(initialLibrary: LibraryState) {
    apiMocks.fetchLibrary.mockResolvedValue(initialLibrary);

    let latestStudio!: ReturnType<typeof useAdminStudio>;
    const toasts: { text: string; tone?: string }[] = [];
    const onUnauthorized = vi.fn();

    function Harness() {
      latestStudio = useAdminStudio({
        authenticated: true,
        onUnauthorized,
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
      get studio() {
        return latestStudio;
      },
      toasts,
      onUnauthorized,
    };
  }

  it('1. undo() and redo() fire server mutations exactly once under React.StrictMode and restore notes after undoing book deletion', async () => {
    const initial: LibraryState = {
      version: 2,
      revision: 1,
      layoutRevision: 1,
      metadataRevision: 1,
      shelves: [SAMPLE_SHELF],
      books: [SAMPLE_BOOK],
      placements: [SAMPLE_PLACEMENT],
      notes: SAMPLE_NOTES,
    };

    const h = mountStudio(initial);
    await flushPromises();
    expect(h.studio.loadState).toBe('ready');
    expect(h.studio.state.notes).toHaveLength(2);

    // Soft-delete book-1
    apiMocks.softDeleteAdminBook.mockResolvedValueOnce({
      ok: true,
      id: 'book-1',
      placements: [],
      revision: 2,
    });

    act(() => {
      h.studio.deleteBook('book-1');
    });
    await flushPromises();

    expect(apiMocks.softDeleteAdminBook).toHaveBeenCalledTimes(1);
    expect(h.studio.state.books).toHaveLength(0);
    expect(h.studio.state.notes).toHaveLength(0);
    expect(h.studio.canUndo).toBe(true);
    expect(h.studio.canRedo).toBe(false);

    // Undo deletion under StrictMode -> restoreAdminBook must be called EXACTLY ONCE
    // and state.notes must be re-synced with both restored notes!
    apiMocks.restoreAdminBook.mockResolvedValueOnce({
      book: SAMPLE_BOOK,
      placements: [SAMPLE_PLACEMENT],
      notes: SAMPLE_NOTES,
      revision: 3,
    });

    act(() => {
      h.studio.undo();
    });
    await flushPromises();

    expect(apiMocks.restoreAdminBook).toHaveBeenCalledTimes(1);
    expect(h.studio.state.books).toHaveLength(1);
    expect(h.studio.state.placements).toHaveLength(1);
    expect(h.studio.state.notes).toHaveLength(2);
    expect(h.studio.state.notes?.map((n) => n.id)).toEqual(['note-1', 'note-2']);
    expect(h.studio.canUndo).toBe(false);
    expect(h.studio.canRedo).toBe(true);

    // Redo deletion under StrictMode -> softDeleteAdminBook must be called EXACTLY ONCE more
    apiMocks.softDeleteAdminBook.mockResolvedValueOnce({
      ok: true,
      id: 'book-1',
      placements: [],
      revision: 4,
    });

    act(() => {
      h.studio.redo();
    });
    await flushPromises();

    expect(apiMocks.softDeleteAdminBook).toHaveBeenCalledTimes(2);
    expect(h.studio.state.books).toHaveLength(0);
    expect(h.studio.state.notes).toHaveLength(0);
    expect(h.studio.canUndo).toBe(true);
    expect(h.studio.canRedo).toBe(false);
  });

  it('2. preserves undo stack entry if server rejects undo mutation', async () => {
    const initial: LibraryState = {
      version: 2,
      revision: 1,
      layoutRevision: 1,
      metadataRevision: 1,
      shelves: [SAMPLE_SHELF],
      books: [],
      placements: [],
      notes: [],
    };

    const h = mountStudio(initial);
    await flushPromises();

    apiMocks.createAdminBook.mockResolvedValueOnce({
      book: SAMPLE_BOOK,
      revision: 2,
    });

    act(() => {
      h.studio.addBook({
        title: SAMPLE_BOOK.title,
        color: SAMPLE_BOOK.color,
        height: SAMPLE_BOOK.height,
        width: SAMPLE_BOOK.width,
        depth: SAMPLE_BOOK.depth,
      });
    });
    await flushPromises();
    expect(h.studio.canUndo).toBe(true);

    // Fail the undo request with a 500 error
    apiMocks.softDeleteAdminBook.mockRejectedValueOnce(
      new ApiError('Temporary server error', 500)
    );

    act(() => {
      h.studio.undo();
    });
    await flushPromises();

    // Command was NOT popped or moved to redoStack because the server call failed
    expect(apiMocks.softDeleteAdminBook).toHaveBeenCalledTimes(1);
    expect(h.studio.canUndo).toBe(true);
    expect(h.studio.canRedo).toBe(false);
    expect(h.studio.state.books).toHaveLength(1);
  });

  it('3. applies optimistic placement immediately and rolls back cleanly on 409 Conflict', async () => {
    const initial: LibraryState = {
      version: 2,
      revision: 5,
      layoutRevision: 5,
      metadataRevision: 1,
      shelves: [SAMPLE_SHELF],
      books: [SAMPLE_BOOK],
      placements: [SAMPLE_PLACEMENT],
      notes: [],
    };

    const h = mountStudio(initial);
    await flushPromises();

    let rejectPlacement!: (err: unknown) => void;
    apiMocks.setAdminBookPlacement.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectPlacement = reject;
        })
    );

    const movedPlacement: Placement = {
      ...SAMPLE_PLACEMENT,
      x: 12,
    };

    act(() => {
      h.studio.placeBook('book-1', movedPlacement, 'wall-shelf');
    });

    // Immediately updated optimistically BEFORE network resolves
    expect(h.studio.state.placements[0].x).toBe(12);

    // Let the serialized mutation queue invoke setAdminBookPlacement
    await flushPromises(2);
    expect(apiMocks.setAdminBookPlacement).toHaveBeenCalledTimes(1);

    // Server responds with 409 Conflict
    act(() => {
      rejectPlacement(
        new ApiError('Layout updated elsewhere', 409, {
          code: 'REVISION_CONFLICT',
          currentRevision: 6,
        })
      );
    });
    await flushPromises();

    // Cleanly rolled back to confirmed x=2 and conflict banner activated
    expect(h.studio.state.placements[0].x).toBe(2);
    expect(h.studio.conflict).not.toBeNull();
    expect(h.studio.conflict?.currentRevision).toBe(6);
  });
});
