import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { DEFAULT_SHELVES, generateId } from '../engine/defaults';
import { formatCm } from '../engine/physics';
import { SHELF_LIMITS } from '../shared/validation';
import type { Placement, Shelf } from '../types';

interface EditShelvesModalProps {
  shelves: Shelf[];
  placements: Placement[];
  onSave: (updatedShelves: Shelf[]) => void;
  onClose: () => void;
}

interface RectShelfDraft {
  id: string;
  name: string;
  subtitle: string;
  type: 'rect';
  width: string;
  height: string;
  depth: string;
}

interface LShapeShelfDraft {
  id: string;
  name: string;
  subtitle: string;
  type: 'l-shape';
  tallSide: 'left' | 'right';
  totalWidth: string;
  tallWidth: string;
  tallHeight: string;
  lowHeight: string;
  depth: string;
}

type ShelfDraft = RectShelfDraft | LShapeShelfDraft;

function shelfToDraft(shelf: Shelf): ShelfDraft {
  if (shelf.type === 'rect') {
    return {
      id: shelf.id,
      name: shelf.name,
      subtitle: shelf.subtitle ?? 'Rectangular',
      type: 'rect',
      width: String(shelf.width),
      height: String(shelf.height),
      depth: String(shelf.depth),
    };
  }
  return {
    id: shelf.id,
    name: shelf.name,
    subtitle: shelf.subtitle ?? (shelf.tallSide === 'left' ? 'Tall Left' : 'Tall Right'),
    type: 'l-shape',
    tallSide: shelf.tallSide,
    totalWidth: String(shelf.totalWidth),
    tallWidth: String(shelf.tallWidth),
    tallHeight: String(shelf.tallHeight),
    lowHeight: String(shelf.lowHeight),
    depth: String(shelf.depth),
  };
}

function parseStrictNumber(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;
  return Number(trimmed);
}

function roundDim(val: number): number {
  return Math.round(val * 100) / 100;
}

export const EditShelvesModal: React.FC<EditShelvesModalProps> = ({
  shelves,
  placements,
  onSave,
  onClose,
}) => {
  const [drafts, setDrafts] = useState<ShelfDraft[]>(() => shelves.map(shelfToDraft));
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const placedCountByShelfId = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of placements) {
      map.set(p.shelfId, (map.get(p.shelfId) ?? 0) + 1);
    }
    return map;
  }, [placements]);

  const removedPlacedBookCount = useMemo(() => {
    const keptIds = new Set(drafts.map((d) => d.id));
    let count = 0;
    for (const p of placements) {
      if (!keptIds.has(p.shelfId)) count++;
    }
    return count;
  }, [drafts, placements]);

  const updateDraft = (id: string, patch: Partial<RectShelfDraft> | Partial<LShapeShelfDraft>) => {
    setDrafts((prev) =>
      prev.map((d) => (d.id === id ? ({ ...d, ...patch } as ShelfDraft) : d))
    );
  };

  const handleAddRectShelf = () => {
    const count = drafts.length + 1;
    setDrafts((prev) => [
      ...prev,
      {
        id: generateId('shelf'),
        name: `Shelf ${count}`,
        subtitle: 'Rectangular',
        type: 'rect',
        width: '45',
        height: '25',
        depth: '20',
      },
    ]);
    setError(null);
  };

  const handleAddLShapeShelf = () => {
    const count = drafts.length + 1;
    setDrafts((prev) => [
      ...prev,
      {
        id: generateId('niche'),
        name: `L-Shaped Shelf ${count}`,
        subtitle: 'Tall Left',
        type: 'l-shape',
        tallSide: 'left',
        totalWidth: '34.4',
        tallWidth: '17',
        tallHeight: '27.4',
        lowHeight: '17.8',
        depth: '22',
      },
    ]);
    setError(null);
  };

  const handleRequestRemove = (id: string) => {
    if (drafts.length <= 1) return;
    const placedCount = placedCountByShelfId.get(id) ?? 0;
    if (placedCount > 0 && confirmRemoveId !== id) {
      setConfirmRemoveId(id);
      return;
    }
    setDrafts((prev) => prev.filter((d) => d.id !== id));
    setConfirmRemoveId(null);
    setError(null);
  };

  const handleResetDefaults = () => {
    setDrafts(DEFAULT_SHELVES.map(shelfToDraft));
    setConfirmRemoveId(null);
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (drafts.length === 0) {
      setError('At least one shelf is required.');
      return;
    }

    const parsedShelves: Shelf[] = [];

    for (const draft of drafts) {
      const name = draft.name.trim();
      if (name.length < SHELF_LIMITS.nameMinLength || name.length > SHELF_LIMITS.nameMaxLength) {
        setError(
          `Shelf name must be between ${SHELF_LIMITS.nameMinLength} and ${SHELF_LIMITS.nameMaxLength} characters.`
        );
        return;
      }

      const depth = parseStrictNumber(draft.depth);
      if (
        !Number.isFinite(depth) ||
        depth < SHELF_LIMITS.depthMinCm ||
        depth > SHELF_LIMITS.depthMaxCm
      ) {
        setError(
          `${name}: depth must be between ${SHELF_LIMITS.depthMinCm} and ${SHELF_LIMITS.depthMaxCm} cm.`
        );
        return;
      }

      if (draft.type === 'rect') {
        const width = parseStrictNumber(draft.width);
        const height = parseStrictNumber(draft.height);
        if (
          !Number.isFinite(width) ||
          width < SHELF_LIMITS.rectWidthMinCm ||
          width > SHELF_LIMITS.rectWidthMaxCm
        ) {
          setError(
            `${name}: width must be between ${SHELF_LIMITS.rectWidthMinCm} and ${SHELF_LIMITS.rectWidthMaxCm} cm.`
          );
          return;
        }
        if (
          !Number.isFinite(height) ||
          height < SHELF_LIMITS.rectHeightMinCm ||
          height > SHELF_LIMITS.rectHeightMaxCm
        ) {
          setError(
            `${name}: height must be between ${SHELF_LIMITS.rectHeightMinCm} and ${SHELF_LIMITS.rectHeightMaxCm} cm.`
          );
          return;
        }
        parsedShelves.push({
          id: draft.id,
          name,
          subtitle: 'Rectangular',
          type: 'rect',
          width: roundDim(width),
          height: roundDim(height),
          depth: roundDim(depth),
        });
      } else {
        const totalWidth = parseStrictNumber(draft.totalWidth);
        const tallWidth = parseStrictNumber(draft.tallWidth);
        const tallHeight = parseStrictNumber(draft.tallHeight);
        const lowHeight = parseStrictNumber(draft.lowHeight);

        if (
          !Number.isFinite(totalWidth) ||
          totalWidth < SHELF_LIMITS.lTotalWidthMinCm ||
          totalWidth > SHELF_LIMITS.lTotalWidthMaxCm
        ) {
          setError(
            `${name}: total width must be between ${SHELF_LIMITS.lTotalWidthMinCm} and ${SHELF_LIMITS.lTotalWidthMaxCm} cm.`
          );
          return;
        }
        if (
          !Number.isFinite(tallWidth) ||
          tallWidth < SHELF_LIMITS.lTallWidthMinCm ||
          tallWidth >= totalWidth - SHELF_LIMITS.lTallWidthMarginCm
        ) {
          setError(
            `${name}: tall zone width must be at least ${SHELF_LIMITS.lTallWidthMinCm} cm and at least ${SHELF_LIMITS.lTallWidthMarginCm} cm less than total width.`
          );
          return;
        }
        if (
          !Number.isFinite(tallHeight) ||
          tallHeight < SHELF_LIMITS.lTallHeightMinCm ||
          tallHeight > SHELF_LIMITS.lTallHeightMaxCm
        ) {
          setError(
            `${name}: tall height must be between ${SHELF_LIMITS.lTallHeightMinCm} and ${SHELF_LIMITS.lTallHeightMaxCm} cm.`
          );
          return;
        }
        if (
          !Number.isFinite(lowHeight) ||
          lowHeight < SHELF_LIMITS.lLowHeightMinCm ||
          lowHeight >= tallHeight - SHELF_LIMITS.lLowHeightMarginCm
        ) {
          setError(
            `${name}: low height must be at least ${SHELF_LIMITS.lLowHeightMinCm} cm and at least ${SHELF_LIMITS.lLowHeightMarginCm} cm less than tall height.`
          );
          return;
        }

        parsedShelves.push({
          id: draft.id,
          name,
          subtitle: draft.tallSide === 'left' ? 'Tall Left' : 'Tall Right',
          type: 'l-shape',
          tallSide: draft.tallSide,
          totalWidth: roundDim(totalWidth),
          tallWidth: roundDim(tallWidth),
          tallHeight: roundDim(tallHeight),
          lowHeight: roundDim(lowHeight),
          depth: roundDim(depth),
        });
      }
    }

    setError(null);
    onSave(parsedShelves);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Edit Shelves"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-card__header">
          <div className="modal-card__title">
            <SlidersHorizontal size={17} />
            <h2>Edit Shelves (cm)</h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="modal-card__body">
          <p className="modal-intro">
            Add, remove, or adjust your shelf measurements. All shelves share the same real-world scale. Books that no longer fit or sit on a removed shelf safely return to unplaced inventory.
          </p>

          <div className="shelf-add-bar">
            <button
              type="button"
              className="btn btn--secondary btn--xs"
              onClick={handleAddRectShelf}
            >
              <Plus size={13} />
              <span>Add Rectangular Shelf</span>
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--xs"
              onClick={handleAddLShapeShelf}
            >
              <Plus size={13} />
              <span>Add L-Shaped Shelf</span>
            </button>
          </div>

          <div className="shelf-edit-list">
            {drafts.map((shelf) => {
              const placedCount = placedCountByShelfId.get(shelf.id) ?? 0;
              const isConfirmingRemove = confirmRemoveId === shelf.id;

              if (shelf.type === 'rect') {
                return (
                  <div key={shelf.id} className="shelf-edit-group">
                    <div className="shelf-edit-group__header">
                      <div className="shelf-edit-group__title-wrap">
                        <input
                          type="text"
                          className="shelf-edit-name-input"
                          value={shelf.name}
                          onChange={(e) => updateDraft(shelf.id, { name: e.target.value })}
                          maxLength={SHELF_LIMITS.nameMaxLength}
                          aria-label="Shelf name"
                          placeholder="Shelf name"
                        />
                        <span className="shelf-card__badge">Rectangular</span>
                        {placedCount > 0 && (
                          <span className="shelf-edit-count mono">
                            {placedCount} {placedCount === 1 ? 'book' : 'books'}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        className="icon-btn icon-btn--danger"
                        disabled={drafts.length <= 1}
                        onClick={() => handleRequestRemove(shelf.id)}
                        title={
                          drafts.length <= 1
                            ? 'At least one shelf is required'
                            : `Remove ${shelf.name}`
                        }
                        aria-label={`Remove ${shelf.name}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>

                    {isConfirmingRemove && (
                      <div className="shelf-remove-warn" role="alert">
                        <AlertTriangle size={14} />
                        <span>
                          Removing this shelf returns {placedCount}{' '}
                          {placedCount === 1 ? 'book' : 'books'} to unplaced inventory.
                        </span>
                        <div className="shelf-remove-warn__actions">
                          <button
                            type="button"
                            className="btn btn--ghost btn--xs"
                            onClick={() => setConfirmRemoveId(null)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="btn btn--danger btn--xs"
                            onClick={() => handleRequestRemove(shelf.id)}
                          >
                            Remove Shelf
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="shelf-edit-grid shelf-edit-grid--3">
                      <label className="form-field">
                        <span>Width (cm)</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          className="mono"
                          step="0.1"
                          min={SHELF_LIMITS.rectWidthMinCm}
                          max={SHELF_LIMITS.rectWidthMaxCm}
                          value={shelf.width}
                          onChange={(e) => updateDraft(shelf.id, { width: e.target.value })}
                        />
                      </label>
                      <label className="form-field">
                        <span>Height (cm)</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          className="mono"
                          step="0.1"
                          min={SHELF_LIMITS.rectHeightMinCm}
                          max={SHELF_LIMITS.rectHeightMaxCm}
                          value={shelf.height}
                          onChange={(e) => updateDraft(shelf.id, { height: e.target.value })}
                        />
                      </label>
                      <label className="form-field">
                        <span>Depth (cm)</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          className="mono"
                          step="0.1"
                          min={SHELF_LIMITS.depthMinCm}
                          max={SHELF_LIMITS.depthMaxCm}
                          value={shelf.depth}
                          onChange={(e) => updateDraft(shelf.id, { depth: e.target.value })}
                        />
                      </label>
                    </div>
                  </div>
                );
              }

              const totalWNum = parseStrictNumber(shelf.totalWidth);
              const tallWNum = parseStrictNumber(shelf.tallWidth);
              const tallHNum = parseStrictNumber(shelf.tallHeight);
              const lowHNum = parseStrictNumber(shelf.lowHeight);
              const hasValidDerived =
                Number.isFinite(totalWNum) &&
                Number.isFinite(tallWNum) &&
                Number.isFinite(tallHNum) &&
                Number.isFinite(lowHNum) &&
                totalWNum > tallWNum &&
                tallHNum > lowHNum;
              const lowWidth = hasValidDerived ? totalWNum - tallWNum : null;
              const cutoutHeight = hasValidDerived ? tallHNum - lowHNum : null;

              return (
                <div key={shelf.id} className="shelf-edit-group">
                  <div className="shelf-edit-group__header">
                    <div className="shelf-edit-group__title-wrap">
                      <input
                        type="text"
                        className="shelf-edit-name-input"
                        value={shelf.name}
                        onChange={(e) => updateDraft(shelf.id, { name: e.target.value })}
                        maxLength={SHELF_LIMITS.nameMaxLength}
                        aria-label="Shelf name"
                        placeholder="Shelf name"
                      />
                      <select
                        className="shelf-side-select"
                        value={shelf.tallSide}
                        onChange={(e) =>
                          updateDraft(shelf.id, {
                            tallSide: e.target.value === 'right' ? 'right' : 'left',
                          })
                        }
                        aria-label={`Tall side for ${shelf.name}`}
                      >
                        <option value="left">Tall Left</option>
                        <option value="right">Tall Right</option>
                      </select>
                      {placedCount > 0 && (
                        <span className="shelf-edit-count mono">
                          {placedCount} {placedCount === 1 ? 'book' : 'books'}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      className="icon-btn icon-btn--danger"
                      disabled={drafts.length <= 1}
                      onClick={() => handleRequestRemove(shelf.id)}
                      title={
                        drafts.length <= 1
                          ? 'At least one shelf is required'
                          : `Remove ${shelf.name}`
                      }
                      aria-label={`Remove ${shelf.name}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>

                  {isConfirmingRemove && (
                    <div className="shelf-remove-warn" role="alert">
                      <AlertTriangle size={14} />
                      <span>
                        Removing this shelf returns {placedCount}{' '}
                        {placedCount === 1 ? 'book' : 'books'} to unplaced inventory.
                      </span>
                      <div className="shelf-remove-warn__actions">
                        <button
                          type="button"
                          className="btn btn--ghost btn--xs"
                          onClick={() => setConfirmRemoveId(null)}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn btn--danger btn--xs"
                          onClick={() => handleRequestRemove(shelf.id)}
                        >
                          Remove Shelf
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="shelf-edit-grid shelf-edit-grid--5">
                    <label className="form-field">
                      <span>Total W (cm)</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        className="mono"
                        step="0.1"
                        min={SHELF_LIMITS.lTotalWidthMinCm}
                        max={SHELF_LIMITS.lTotalWidthMaxCm}
                        value={shelf.totalWidth}
                        onChange={(e) =>
                          updateDraft(shelf.id, { totalWidth: e.target.value })
                        }
                      />
                    </label>
                    <label className="form-field">
                      <span>Tall Zone W</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        className="mono"
                        step="0.1"
                        min={SHELF_LIMITS.lTallWidthMinCm}
                        max={SHELF_LIMITS.lTotalWidthMaxCm}
                        value={shelf.tallWidth}
                        onChange={(e) =>
                          updateDraft(shelf.id, { tallWidth: e.target.value })
                        }
                      />
                    </label>
                    <label className="form-field">
                      <span>Tall H (cm)</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        className="mono"
                        step="0.1"
                        min={SHELF_LIMITS.lTallHeightMinCm}
                        max={SHELF_LIMITS.lTallHeightMaxCm}
                        value={shelf.tallHeight}
                        onChange={(e) =>
                          updateDraft(shelf.id, { tallHeight: e.target.value })
                        }
                      />
                    </label>
                    <label className="form-field">
                      <span>Low H (cm)</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        className="mono"
                        step="0.1"
                        min={SHELF_LIMITS.lLowHeightMinCm}
                        max={SHELF_LIMITS.lTallHeightMaxCm}
                        value={shelf.lowHeight}
                        onChange={(e) =>
                          updateDraft(shelf.id, { lowHeight: e.target.value })
                        }
                      />
                    </label>
                    <label className="form-field">
                      <span>Depth (cm)</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        className="mono"
                        step="0.1"
                        min={SHELF_LIMITS.depthMinCm}
                        max={SHELF_LIMITS.depthMaxCm}
                        value={shelf.depth}
                        onChange={(e) => updateDraft(shelf.id, { depth: e.target.value })}
                      />
                    </label>
                  </div>

                  <div className="shelf-edit-derived mono">
                    {lowWidth !== null && cutoutHeight !== null
                      ? `Low Zone Width: ${formatCm(lowWidth)} cm · Blocked Cutout: ${formatCm(lowWidth)} × ${formatCm(cutoutHeight)} cm`
                      : 'Enter valid dimensions to preview cutout size'}
                  </div>
                </div>
              );
            })}
          </div>

          {removedPlacedBookCount > 0 && (
            <div className="shelf-remove-warn" role="status">
              <AlertTriangle size={14} />
              <span>
                Saving will return {removedPlacedBookCount}{' '}
                {removedPlacedBookCount === 1 ? 'book' : 'books'} from removed{' '}
                {removedPlacedBookCount === 1 ? 'shelf' : 'shelves'} to unplaced inventory.
              </span>
            </div>
          )}

          {error && <p className="form-error">{error}</p>}

          <div className="modal-card__footer">
            <button
              type="button"
              className="btn btn--ghost"
              onClick={handleResetDefaults}
            >
              <RotateCcw size={14} />
              <span>Reset Defaults</span>
            </button>

            <div className="modal-card__footer-right">
              <button
                type="button"
                className="btn btn--ghost"
                onClick={onClose}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn--primary">
                <Save size={14} />
                <span>Apply &amp; Save</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
