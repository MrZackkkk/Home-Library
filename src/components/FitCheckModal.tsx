import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Ruler,
  X,
  XCircle,
} from 'lucide-react';
import { evaluateBookstoreFit, formatCm } from '../engine/physics';
import type { Book, Placement, Shelf } from '../types';

interface FitCheckModalProps {
  shelves: Shelf[];
  placements: Placement[];
  bookMap: Map<string, Book>;
  onClose: () => void;
}

const BOOK_SIZE_PRESETS = [
  { label: 'Paperback', height: '20.0', width: '2.0', depth: '13.0' },
  { label: 'Trade PB', height: '21.5', width: '2.8', depth: '14.5' },
  { label: 'Hardcover', height: '24.0', width: '3.5', depth: '16.5' },
  { label: 'Large Folio', height: '27.0', width: '3.2', depth: '22.5' },
];

export const FitCheckModal: React.FC<FitCheckModalProps> = ({
  shelves,
  placements,
  bookMap,
  onClose,
}) => {
  const [heightStr, setHeightStr] = useState('21.0');
  const [widthStr, setWidthStr] = useState('2.5');
  const [depthStr, setDepthStr] = useState('14.0');

  const dims = useMemo(() => {
    const height = parseFloat(heightStr);
    const width = parseFloat(widthStr);
    const depth = parseFloat(depthStr);
    const valid =
      Number.isFinite(height) &&
      height > 0 &&
      height <= 80 &&
      Number.isFinite(width) &&
      width > 0 &&
      width <= 40 &&
      Number.isFinite(depth) &&
      depth > 0 &&
      depth <= 60;
    return { height, width, depth, valid };
  }, [heightStr, widthStr, depthStr]);

  const results = useMemo(() => {
    if (!dims.valid) return [];
    return evaluateBookstoreFit(shelves, placements, bookMap, {
      height: dims.height,
      width: dims.width,
      depth: dims.depth,
    });
  }, [bookMap, dims, placements, shelves]);

  const fittingCount = results.filter((r) => r.standing.fits || r.flat.fits).length;

  const formatZoneLabel = (zone?: string) => {
    if (zone === 'tall') return 'Tall Zone';
    if (zone === 'low') return 'Low Zone';
    if (zone === 'spanning') return 'Lower Span';
    return '';
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Bookstore Fit Check"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card modal-card--fitcheck">
        <div className="modal-card__header">
          <div className="modal-card__title">
            <Ruler size={17} />
            <h2>Bookstore Fit Check</h2>
          </div>
          <button
            type="button"
            className="icon-btn icon-btn--lg"
            onClick={onClose}
            aria-label="Close fit check"
          >
            <X size={17} />
          </button>
        </div>

        <div className="modal-card__body">
          <p className="modal-intro">
            Measure a book in the store to check where it fits on your current shelves — without changing your library.
          </p>

          {/* Quick Format Presets */}
          <div className="fit-presets">
            {BOOK_SIZE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="fit-preset-chip"
                onClick={() => {
                  setHeightStr(preset.height);
                  setWidthStr(preset.width);
                  setDepthStr(preset.depth);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {/* Dimensions Inputs */}
          <div className="form-dims-grid fit-dims-grid">
            <label className="form-field">
              <span>Height (cm)</span>
              <input
                type="number"
                inputMode="decimal"
                className="mono"
                step="0.1"
                min="1"
                max="80"
                value={heightStr}
                onChange={(e) => setHeightStr(e.target.value)}
              />
            </label>
            <label className="form-field">
              <span>Spine W (cm)</span>
              <input
                type="number"
                inputMode="decimal"
                className="mono"
                step="0.1"
                min="0.2"
                max="40"
                value={widthStr}
                onChange={(e) => setWidthStr(e.target.value)}
              />
            </label>
            <label className="form-field">
              <span>Depth (cm)</span>
              <input
                type="number"
                inputMode="decimal"
                className="mono"
                step="0.1"
                min="1"
                max="60"
                value={depthStr}
                onChange={(e) => setDepthStr(e.target.value)}
              />
            </label>
          </div>

          {!dims.valid ? (
            <div className="fit-summary fit-summary--invalid">
              Enter valid positive dimensions in centimeters.
            </div>
          ) : (
            <>
              <div
                className={`fit-summary ${
                  fittingCount > 0 ? 'fit-summary--ok' : 'fit-summary--none'
                }`}
              >
                {fittingCount > 0 ? (
                  <>
                    <CheckCircle2 size={15} />
                    <span>
                      Fits on <strong>{fittingCount}</strong> of {results.length}{' '}
                      {results.length === 1 ? 'shelf' : 'shelves'} with your current layout.
                    </span>
                  </>
                ) : (
                  <>
                    <XCircle size={15} />
                    <span>
                      Does not fit on any shelf in its current layout without rearranging.
                    </span>
                  </>
                )}
              </div>

              <div className="fit-results-list">
                {results.map((res) => {
                  const anyFit = res.standing.fits || res.flat.fits;
                  const statusTone = !anyFit
                    ? 'none'
                    : res.depthOk
                    ? 'ok'
                    : 'warn';

                  return (
                    <div
                      key={res.shelf.id}
                      className={`fit-result-card fit-result-card--${statusTone}`}
                    >
                      <div className="fit-result-card__header">
                        <div>
                          <strong>{res.shelf.name}</strong>
                          <span className="fit-result-card__sub mono">
                            Free floor {formatCm(res.freeFloorWidthCm)} cm · Depth{' '}
                            {formatCm(res.shelf.depth)} cm
                          </span>
                        </div>

                        {anyFit ? (
                          res.depthOk ? (
                            <span className="fit-badge fit-badge--ok">
                              <CheckCircle2 size={12} /> Fits
                            </span>
                          ) : (
                            <span className="fit-badge fit-badge--warn">
                              <AlertTriangle size={12} /> Overhang
                            </span>
                          )
                        ) : (
                          <span className="fit-badge fit-badge--none">
                            <XCircle size={12} /> No Fit
                          </span>
                        )}
                      </div>

                      <div className="fit-result-rows">
                        {/* Standing Row */}
                        <div className="fit-result-row">
                          <span className="fit-result-row__label">Standing</span>
                          {res.standing.fits ? (
                            <span className="fit-result-row__val fit-result-row__val--ok">
                              Fits
                              {formatZoneLabel(res.standing.zone)
                                ? ` (${formatZoneLabel(res.standing.zone)})`
                                : ''}
                              {res.standing.stacked ? ' · stacked' : ''}
                              {' · '}
                              <span className="mono">
                                {formatCm(res.standing.verticalClearanceCm ?? 0)} cm
                              </span>{' '}
                              clearance
                            </span>
                          ) : (
                            <span className="fit-result-row__val fit-result-row__val--no">
                              {res.standing.reason ?? 'Does not fit'}
                            </span>
                          )}
                        </div>

                        {/* Lying Flat Row */}
                        <div className="fit-result-row">
                          <span className="fit-result-row__label">Lying Flat</span>
                          {res.flat.fits ? (
                            <span className="fit-result-row__val fit-result-row__val--ok">
                              Fits{res.flat.stacked ? ' (stacked)' : ' (floor)'}
                              {' · '}
                              <span className="mono">
                                {formatCm(res.flat.verticalClearanceCm ?? 0)} cm
                              </span>{' '}
                              clearance
                            </span>
                          ) : (
                            <span className="fit-result-row__val fit-result-row__val--no">
                              {res.flat.reason ?? 'Does not fit'}
                            </span>
                          )}
                        </div>

                        {/* Depth Row */}
                        <div className="fit-result-row">
                          <span className="fit-result-row__label">Depth</span>
                          {res.depthOk ? (
                            <span className="fit-result-row__val fit-result-row__val--ok">
                              Depth OK (<span className="mono">{formatCm(res.depthMarginCm)} cm</span> spare)
                            </span>
                          ) : (
                            <span className="fit-result-row__val fit-result-row__val--warn">
                              Overhangs by <span className="mono">+{formatCm(res.overhangCm)} cm</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
