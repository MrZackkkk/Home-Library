import React, { useState } from 'react';
import { RotateCcw, Save, SlidersHorizontal, X } from 'lucide-react';
import { DEFAULT_SHELVES } from '../engine/defaults';
import { formatCm } from '../engine/physics';
import type { LShapeShelf, RectShelf, Shelf } from '../types';

interface EditShelvesModalProps {
  shelves: Shelf[];
  onSave: (updatedShelves: Shelf[]) => void;
  onClose: () => void;
}

export const EditShelvesModal: React.FC<EditShelvesModalProps> = ({
  shelves,
  onSave,
  onClose,
}) => {
  const [drafts, setDrafts] = useState<Shelf[]>(() =>
    shelves.map((s) => ({ ...s }))
  );
  const [error, setError] = useState<string | null>(null);

  const updateRect = (id: string, field: keyof RectShelf, val: number) => {
    setDrafts((prev) =>
      prev.map((s) =>
        s.id === id && s.type === 'rect' ? { ...s, [field]: val } : s
      )
    );
  };

  const updateLShape = (id: string, field: keyof LShapeShelf, val: number) => {
    setDrafts((prev) =>
      prev.map((s) =>
        s.id === id && s.type === 'l-shape' ? { ...s, [field]: val } : s
      )
    );
  };

  const handleResetDefaults = () => {
    setDrafts(DEFAULT_SHELVES.map((s) => ({ ...s })));
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    for (const shelf of drafts) {
      if (shelf.type === 'rect') {
        if (!(shelf.width >= 5 && shelf.height >= 5 && shelf.depth >= 5)) {
          setError(`${shelf.name}: all dimensions must be at least 5 cm.`);
          return;
        }
      } else {
        if (
          !(
            shelf.totalWidth >= 10 &&
            shelf.tallWidth >= 3 &&
            shelf.tallWidth < shelf.totalWidth - 2 &&
            shelf.tallHeight >= 10 &&
            shelf.lowHeight >= 5 &&
            shelf.lowHeight < shelf.tallHeight - 1 &&
            shelf.depth >= 5
          )
        ) {
          setError(
            `${shelf.name}: check that Tall Width < Total Width and Low Height < Tall Height.`
          );
          return;
        }
      }
    }

    setError(null);
    onSave(drafts);
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Edit Shelf Dimensions"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-card__header">
          <div className="modal-card__title">
            <SlidersHorizontal size={17} />
            <h2>Edit Shelf Dimensions (cm)</h2>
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

        <form onSubmit={handleSubmit} className="modal-card__body">
          <p className="modal-intro">
            Adjust real-world measurements if needed. All three shelves remain
            locked to the same shared cm-to-px scale. Books that no longer fit
            after shrinking a shelf will safely return to your inventory.
          </p>

          <div className="shelf-edit-list">
            {drafts.map((shelf) => {
              if (shelf.type === 'rect') {
                return (
                  <div key={shelf.id} className="shelf-edit-group">
                    <div className="shelf-edit-group__header">
                      <strong>{shelf.name}</strong>
                      <span className="shelf-card__badge">Rectangular</span>
                    </div>

                    <div className="shelf-edit-grid shelf-edit-grid--3">
                      <label className="form-field">
                        <span>Width (cm)</span>
                        <input
                          type="number"
                          className="mono"
                          step="0.1"
                          min="5"
                          max="200"
                          value={shelf.width}
                          onChange={(e) =>
                            updateRect(
                              shelf.id,
                              'width',
                              parseFloat(e.target.value) || 0
                            )
                          }
                        />
                      </label>
                      <label className="form-field">
                        <span>Height (cm)</span>
                        <input
                          type="number"
                          className="mono"
                          step="0.1"
                          min="5"
                          max="120"
                          value={shelf.height}
                          onChange={(e) =>
                            updateRect(
                              shelf.id,
                              'height',
                              parseFloat(e.target.value) || 0
                            )
                          }
                        />
                      </label>
                      <label className="form-field">
                        <span>Depth (cm)</span>
                        <input
                          type="number"
                          className="mono"
                          step="0.1"
                          min="5"
                          max="80"
                          value={shelf.depth}
                          onChange={(e) =>
                            updateRect(
                              shelf.id,
                              'depth',
                              parseFloat(e.target.value) || 0
                            )
                          }
                        />
                      </label>
                    </div>
                  </div>
                );
              }

              const lowWidth = Math.max(0, shelf.totalWidth - shelf.tallWidth);
              const cutoutHeight = Math.max(
                0,
                shelf.tallHeight - shelf.lowHeight
              );

              return (
                <div key={shelf.id} className="shelf-edit-group">
                  <div className="shelf-edit-group__header">
                    <strong>{shelf.name}</strong>
                    <span className="shelf-card__badge">
                      {shelf.tallSide === 'left'
                        ? 'Tall Left · Cutout Top-Right'
                        : 'Tall Right · Cutout Top-Left'}
                    </span>
                  </div>

                  <div className="shelf-edit-grid shelf-edit-grid--5">
                    <label className="form-field">
                      <span>Total W (cm)</span>
                      <input
                        type="number"
                        className="mono"
                        step="0.1"
                        min="10"
                        max="200"
                        value={shelf.totalWidth}
                        onChange={(e) =>
                          updateLShape(
                            shelf.id,
                            'totalWidth',
                            parseFloat(e.target.value) || 0
                          )
                        }
                      />
                    </label>
                    <label className="form-field">
                      <span>Tall Zone W</span>
                      <input
                        type="number"
                        className="mono"
                        step="0.1"
                        min="3"
                        max="180"
                        value={shelf.tallWidth}
                        onChange={(e) =>
                          updateLShape(
                            shelf.id,
                            'tallWidth',
                            parseFloat(e.target.value) || 0
                          )
                        }
                      />
                    </label>
                    <label className="form-field">
                      <span>Tall H (cm)</span>
                      <input
                        type="number"
                        className="mono"
                        step="0.1"
                        min="10"
                        max="120"
                        value={shelf.tallHeight}
                        onChange={(e) =>
                          updateLShape(
                            shelf.id,
                            'tallHeight',
                            parseFloat(e.target.value) || 0
                          )
                        }
                      />
                    </label>
                    <label className="form-field">
                      <span>Low H (cm)</span>
                      <input
                        type="number"
                        className="mono"
                        step="0.1"
                        min="5"
                        max="120"
                        value={shelf.lowHeight}
                        onChange={(e) =>
                          updateLShape(
                            shelf.id,
                            'lowHeight',
                            parseFloat(e.target.value) || 0
                          )
                        }
                      />
                    </label>
                    <label className="form-field">
                      <span>Depth (cm)</span>
                      <input
                        type="number"
                        className="mono"
                        step="0.1"
                        min="5"
                        max="80"
                        value={shelf.depth}
                        onChange={(e) =>
                          updateLShape(
                            shelf.id,
                            'depth',
                            parseFloat(e.target.value) || 0
                          )
                        }
                      />
                    </label>
                  </div>

                  <div className="shelf-edit-derived mono">
                    Computed Low Zone Width: {formatCm(lowWidth)} cm · Blocked
                    Cutout: {formatCm(lowWidth)} × {formatCm(cutoutHeight)} cm
                  </div>
                </div>
              );
            })}
          </div>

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
