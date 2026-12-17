import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeSnappedPlacement,
  getPlacedBookRects,
  getVisualDimensions,
} from '../engine/physics';
import type {
  Book,
  LibraryState,
  Orientation,
  Placement,
  Shelf,
  SnapResult,
} from '../types';

export interface DragSession {
  book: Book;
  source: 'inventory' | 'shelf';
  originShelfId?: string;
  originPlacement?: Placement;
  orientation: Orientation;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  clientX: number;
  clientY: number;
  grabOffsetXCm: number;
  grabOffsetYCm: number;
  isDragging: boolean;
  hoverShelfId: string | null;
  hoverInventory: boolean;
  snap: SnapResult | null;
  altPressed: boolean;
}

interface CachedDragRects {
  sidebar: DOMRect | null;
  shelves: Map<string, DOMRect>;
}

interface PendingPointerSample {
  pointerId: number;
  clientX: number;
  clientY: number;
  altKey: boolean;
}

const DRAG_THRESHOLD_PX = 4;
const SHELF_HIT_MARGIN_PX = 24;
const EDGE_SCROLL_THRESHOLD_PX = 60;
const EDGE_SCROLL_MAX_STEP_PX = 14;

interface UseShelfDragOptions {
  enabled: boolean;
  state: LibraryState;
  pxPerCm: number;
  shelfInteriorRefs: React.RefObject<Map<string, HTMLDivElement>>;
  sidebarRef: React.RefObject<HTMLElement>;
  canvasRef?: React.RefObject<HTMLElement>;
  onSelectBook: (bookId: string | null) => void;
  onPlaceBook: (
    bookId: string,
    placement: Placement | null,
    originShelfId?: string,
    onDone?: () => void
  ) => void;
  onClearTooltip: () => void;
  showToast: (text: string, tone?: 'info' | 'warning' | 'error') => void;
}

export function useShelfDrag({
  enabled,
  state,
  pxPerCm,
  shelfInteriorRefs,
  sidebarRef,
  canvasRef,
  onSelectBook,
  onPlaceBook,
  onClearTooltip,
  showToast,
}: UseShelfDragOptions) {
  const [drag, setDrag] = useState<DragSession | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;
  const pxPerCmRef = useRef(pxPerCm);
  pxPerCmRef.current = pxPerCm;
  const dragRef = useRef(drag);
  dragRef.current = drag;

  const booksById = useMemo(
    () => new Map(state.books.map((b) => [b.id, b])),
    [state.books]
  );
  const booksByIdRef = useRef(booksById);
  booksByIdRef.current = booksById;

  const cachedRectsRef = useRef<CachedDragRects>({
    sidebar: null,
    shelves: new Map(),
  });

  const refreshRectCache = useCallback(() => {
    const shelvesMap = new Map<string, DOMRect>();
    const interiors = shelfInteriorRefs.current;
    if (interiors) {
      for (const [shelfId, el] of interiors.entries()) {
        shelvesMap.set(shelfId, el.getBoundingClientRect());
      }
    }
    cachedRectsRef.current = {
      sidebar: sidebarRef.current ? sidebarRef.current.getBoundingClientRect() : null,
      shelves: shelvesMap,
    };
  }, [shelfInteriorRefs, sidebarRef]);

  const evaluateDragAtPointer = useCallback(
    (
      session: DragSession,
      clientX: number,
      clientY: number,
      altPressed: boolean
    ): Pick<DragSession, 'hoverShelfId' | 'hoverInventory' | 'snap'> => {
      const current = stateRef.current;
      const scale = pxPerCmRef.current;
      const rectCache = cachedRectsRef.current;

      let hoverInventory = false;
      if (session.source === 'shelf' && rectCache.sidebar) {
        const sbRect = rectCache.sidebar;
        if (
          clientX >= sbRect.left &&
          clientX <= sbRect.right &&
          clientY >= sbRect.top &&
          clientY <= sbRect.bottom
        ) {
          hoverInventory = true;
        }
      }

      if (hoverInventory) {
        return { hoverShelfId: null, hoverInventory: true, snap: null };
      }

      let matchedShelf: Shelf | null = null;
      let matchedRect: DOMRect | null = null;

      for (const shelf of current.shelves) {
        const rect = rectCache.shelves.get(shelf.id);
        if (!rect) continue;
        if (
          clientX >= rect.left - SHELF_HIT_MARGIN_PX &&
          clientX <= rect.right + SHELF_HIT_MARGIN_PX &&
          clientY >= rect.top - SHELF_HIT_MARGIN_PX &&
          clientY <= rect.bottom + SHELF_HIT_MARGIN_PX
        ) {
          matchedShelf = shelf;
          matchedRect = rect;
          break;
        }
      }

      if (!matchedShelf || !matchedRect) {
        return { hoverShelfId: null, hoverInventory: false, snap: null };
      }

      const { w, h } = getVisualDimensions(session.book, session.orientation);
      const pointerXCm = (clientX - matchedRect.left) / scale;
      const pointerYCm = (matchedRect.bottom - clientY) / scale;

      const rawX = pointerXCm - session.grabOffsetXCm;
      const rawY = pointerYCm - session.grabOffsetYCm;

      const others = getPlacedBookRects(
        matchedShelf.id,
        current.placements,
        booksByIdRef.current,
        session.book.id
      );

      const snap = computeSnappedPlacement(matchedShelf, w, h, rawX, rawY, others, {
        disableHorizontalSnap: altPressed,
      });

      return {
        hoverShelfId: matchedShelf.id,
        hoverInventory: false,
        snap,
      };
    },
    []
  );

  const isDragActive = Boolean(drag);

  useEffect(() => {
    if (!isDragActive) return;

    refreshRectCache();

    let rafId: number | null = null;
    let autoScrollRafId: number | null = null;
    let pendingSample: PendingPointerSample | null = null;

    const stopAutoScroll = () => {
      if (autoScrollRafId !== null) {
        window.cancelAnimationFrame(autoScrollRafId);
        autoScrollRafId = null;
      }
    };

    const runAutoScrollStep = () => {
      autoScrollRafId = null;
      const active = dragRef.current;
      const canvasEl = canvasRef?.current;
      if (!active?.isDragging || !canvasEl) return;

      const rect = canvasEl.getBoundingClientRect();
      let dx = 0;
      let dy = 0;

      // Vertical edge auto-scroll
      if (active.clientY < rect.top + EDGE_SCROLL_THRESHOLD_PX) {
        const dist = Math.max(0, active.clientY - rect.top);
        const ratio = (EDGE_SCROLL_THRESHOLD_PX - dist) / EDGE_SCROLL_THRESHOLD_PX;
        dy = -Math.max(1, Math.ceil(ratio * ratio * EDGE_SCROLL_MAX_STEP_PX));
      } else if (active.clientY > rect.bottom - EDGE_SCROLL_THRESHOLD_PX) {
        const dist = Math.max(0, rect.bottom - active.clientY);
        const ratio = (EDGE_SCROLL_THRESHOLD_PX - dist) / EDGE_SCROLL_THRESHOLD_PX;
        dy = Math.max(1, Math.ceil(ratio * ratio * EDGE_SCROLL_MAX_STEP_PX));
      }

      // Horizontal edge auto-scroll
      if (active.clientX > rect.left && active.clientX < rect.left + EDGE_SCROLL_THRESHOLD_PX) {
        const dist = Math.max(0, active.clientX - rect.left);
        const ratio = (EDGE_SCROLL_THRESHOLD_PX - dist) / EDGE_SCROLL_THRESHOLD_PX;
        dx = -Math.max(1, Math.ceil(ratio * ratio * EDGE_SCROLL_MAX_STEP_PX));
      } else if (
        active.clientX < rect.right &&
        active.clientX > rect.right - EDGE_SCROLL_THRESHOLD_PX
      ) {
        const dist = Math.max(0, rect.right - active.clientX);
        const ratio = (EDGE_SCROLL_THRESHOLD_PX - dist) / EDGE_SCROLL_THRESHOLD_PX;
        dx = Math.max(1, Math.ceil(ratio * ratio * EDGE_SCROLL_MAX_STEP_PX));
      }

      if (dx === 0 && dy === 0) return;

      const prevTop = canvasEl.scrollTop;
      const prevLeft = canvasEl.scrollLeft;
      if (dy !== 0) canvasEl.scrollTop += dy;
      if (dx !== 0) canvasEl.scrollLeft += dx;

      if (canvasEl.scrollTop !== prevTop || canvasEl.scrollLeft !== prevLeft) {
        refreshRectCache();
        const evalRes = evaluateDragAtPointer(
          active,
          active.clientX,
          active.clientY,
          active.altPressed
        );
        const nextDrag: DragSession = {
          ...active,
          ...evalRes,
        };
        dragRef.current = nextDrag;
        setDrag(nextDrag);
        autoScrollRafId = window.requestAnimationFrame(runAutoScrollStep);
      }
    };

    const ensureAutoScroll = () => {
      if (autoScrollRafId === null && dragRef.current?.isDragging && canvasRef?.current) {
        autoScrollRafId = window.requestAnimationFrame(runAutoScrollStep);
      }
    };

    const applySample = (sample: PendingPointerSample): DragSession | null => {
      const active = dragRef.current;
      if (!active || sample.pointerId !== active.pointerId) return active;

      const dx = sample.clientX - active.startClientX;
      const dy = sample.clientY - active.startClientY;
      const nowDragging =
        active.isDragging || Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX;

      if (!nowDragging) return active;

      if (!active.isDragging) {
        onClearTooltip();
      }
      const evalRes = evaluateDragAtPointer(
        active,
        sample.clientX,
        sample.clientY,
        sample.altKey
      );

      const nextDrag: DragSession = {
        ...active,
        isDragging: true,
        clientX: sample.clientX,
        clientY: sample.clientY,
        altPressed: sample.altKey,
        ...evalRes,
      };
      dragRef.current = nextDrag;
      setDrag(nextDrag);
      ensureAutoScroll();
      return nextDrag;
    };

    const flushPointerMove = () => {
      rafId = null;
      const sample = pendingSample;
      pendingSample = null;
      if (sample) {
        applySample(sample);
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      const active = dragRef.current;
      if (!active || e.pointerId !== active.pointerId) return;

      pendingSample = {
        pointerId: e.pointerId,
        clientX: e.clientX,
        clientY: e.clientY,
        altKey: e.altKey,
      };

      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushPointerMove);
      }
    };

    const handleViewportLayoutChange = () => {
      refreshRectCache();
      const active = dragRef.current;
      if (active?.isDragging) {
        const evalRes = evaluateDragAtPointer(
          active,
          active.clientX,
          active.clientY,
          active.altPressed
        );
        const nextDrag: DragSession = {
          ...active,
          ...evalRes,
        };
        dragRef.current = nextDrag;
        setDrag(nextDrag);
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      stopAutoScroll();

      let active = dragRef.current;
      if (!active || e.pointerId !== active.pointerId) return;

      if (pendingSample && pendingSample.pointerId === active.pointerId) {
        const finalSample = pendingSample;
        pendingSample = null;
        active = applySample(finalSample) ?? active;
      }

      if (!active.isDragging) {
        if (active.source === 'shelf') {
          onSelectBook(active.book.id);
        }
        setDrag(null);
        return;
      }

      if (active.hoverInventory && active.source === 'shelf') {
        onPlaceBook(active.book.id, null, active.originShelfId, () => {
          onSelectBook(null);
          showToast(`Returned "${active.book.title}" to inventory.`);
        });
      } else if (active.hoverShelfId && active.snap?.valid) {
        const newPlacement: Placement = {
          bookId: active.book.id,
          shelfId: active.hoverShelfId,
          x: active.snap.x,
          y: active.snap.y,
          orientation: active.orientation,
        };
        onPlaceBook(active.book.id, newPlacement, active.originShelfId, () => {
          onSelectBook(active.book.id);
        });
      } else if (active.hoverShelfId && active.snap && !active.snap.valid) {
        showToast(
          active.snap.reason ?? 'Cannot place book in that position.',
          'warning'
        );
      }

      setDrag(null);
    };

    const canvasEl = canvasRef?.current ?? null;
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    window.addEventListener('resize', handleViewportLayoutChange, { passive: true });
    window.addEventListener('scroll', handleViewportLayoutChange, { passive: true });
    canvasEl?.addEventListener('scroll', handleViewportLayoutChange, {
      passive: true,
      capture: true,
    });

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      stopAutoScroll();
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      window.removeEventListener('resize', handleViewportLayoutChange);
      window.removeEventListener('scroll', handleViewportLayoutChange);
      canvasEl?.removeEventListener('scroll', handleViewportLayoutChange, true);
    };
  }, [
    isDragActive,
    canvasRef,
    evaluateDragAtPointer,
    onClearTooltip,
    onPlaceBook,
    onSelectBook,
    refreshRectCache,
    showToast,
  ]);

  const startInventoryDrag = useCallback(
    (e: React.PointerEvent, book: Book) => {
      if (!enabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      onClearTooltip();
      refreshRectCache();
      const { w, h } = getVisualDimensions(book, 'vertical');
      setDrag({
        book,
        source: 'inventory',
        orientation: 'vertical',
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        clientX: e.clientX,
        clientY: e.clientY,
        grabOffsetXCm: w / 2,
        grabOffsetYCm: h / 2,
        isDragging: false,
        hoverShelfId: null,
        hoverInventory: false,
        snap: null,
        altPressed: e.altKey,
      });
    },
    [enabled, onClearTooltip, refreshRectCache]
  );

  const startShelfDrag = useCallback(
    (e: React.PointerEvent, book: Book, placement: Placement) => {
      if (!enabled) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();

      refreshRectCache();
      const rect = cachedRectsRef.current.shelves.get(placement.shelfId);
      const scale = pxPerCmRef.current;
      const { w, h } = getVisualDimensions(book, placement.orientation);

      let grabOffsetXCm = w / 2;
      let grabOffsetYCm = h / 2;
      if (rect) {
        const pointerXCm = (e.clientX - rect.left) / scale;
        const pointerYCm = (rect.bottom - e.clientY) / scale;
        grabOffsetXCm = Math.max(0, Math.min(w, pointerXCm - placement.x));
        grabOffsetYCm = Math.max(0, Math.min(h, pointerYCm - placement.y));
      }

      setDrag({
        book,
        source: 'shelf',
        originShelfId: placement.shelfId,
        originPlacement: placement,
        orientation: placement.orientation,
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        clientX: e.clientX,
        clientY: e.clientY,
        grabOffsetXCm,
        grabOffsetYCm,
        isDragging: false,
        hoverShelfId: placement.shelfId,
        hoverInventory: false,
        snap: null,
        altPressed: e.altKey,
      });
    },
    [enabled, refreshRectCache]
  );

  const rotateActiveDrag = useCallback(() => {
    const active = dragRef.current;
    if (!active || !active.isDragging) return false;
    const nextOrientation: Orientation =
      active.orientation === 'vertical' ? 'horizontal' : 'vertical';
    const { w, h } = getVisualDimensions(active.book, nextOrientation);
    const rotatedSession: DragSession = {
      ...active,
      orientation: nextOrientation,
      grabOffsetXCm: w / 2,
      grabOffsetYCm: h / 2,
    };
    const evalRes = evaluateDragAtPointer(
      rotatedSession,
      active.clientX,
      active.clientY,
      active.altPressed
    );
    const nextDrag = {
      ...rotatedSession,
      ...evalRes,
    };
    dragRef.current = nextDrag;
    setDrag(nextDrag);
    return true;
  }, [evaluateDragAtPointer]);

  const cancelDrag = useCallback(() => {
    if (!dragRef.current) return false;
    dragRef.current = null;
    setDrag(null);
    return true;
  }, []);

  return {
    drag,
    dragRef,
    startInventoryDrag,
    startShelfDrag,
    rotateActiveDrag,
    cancelDrag,
  };
}
