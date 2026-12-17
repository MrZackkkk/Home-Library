import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Ruler,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { evaluateBookstoreFit, formatCm } from '../engine/physics';
import { BOOK_LIMITS } from '../shared/validation';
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

interface CheckedDims {
  height: number;
  width: number;
  depth: number;
}

function parseStrictNumber(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;
  return Number(trimmed);
}

function validateFitDims(
  heightStr: string,
  widthStr: string,
  depthStr: string
): { ok: true; dims: CheckedDims } | { ok: false; error: string } {
  const height = parseStrictNumber(heightStr);
  const width = parseStrictNumber(widthStr);
  const depth = parseStrictNumber(depthStr);

  if (
    !Number.isFinite(height) ||
    height < BOOK_LIMITS.heightMinCm ||
    height > BOOK_LIMITS.heightMaxCm
  ) {
    return {
      ok: false,
      error: `Height must be between ${BOOK_LIMITS.heightMinCm} and ${BOOK_LIMITS.heightMaxCm} cm.`,
    };
  }
  if (
    !Number.isFinite(width) ||
    width < BOOK_LIMITS.widthMinCm ||
    width > BOOK_LIMITS.widthMaxCm
  ) {
    return {
      ok: false,
      error: `Spine width must be between ${BOOK_LIMITS.widthMinCm} and ${BOOK_LIMITS.widthMaxCm} cm.`,
    };
  }
  if (
    !Number.isFinite(depth) ||
    depth < BOOK_LIMITS.depthMinCm ||
    depth > BOOK_LIMITS.depthMaxCm
  ) {
    return {
      ok: false,
      error: `Depth must be between ${BOOK_LIMITS.depthMinCm} and ${BOOK_LIMITS.depthMaxCm} cm.`,
    };
  }

  return {
    ok: true,
    dims: {
      height: Math.round(height * 100) / 100,
      width: Math.round(width * 100) / 100,
      depth: Math.round(depth * 100) / 100,
    },
  };
}

export const FitCheckModal: React.FC<FitCheckModalProps> = ({
  shelves,
  placements,
  bookMap,
  onClose,
}) => {
  const [heightStr, setHeightStr] = useState('21.0');
  const [widthStr, setWidthStr] = useState('2.5');
  const [depthStr, setDepthStr] = useState('14.0');
  const [checkedDims, setCheckedDims] = useState<CheckedDims>({
    height: 21.0,
    width: 2.5,
    depth: 14.0,
  });
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = validateFitDims(heightStr, widthStr, depthStr);
    if (!res.ok) {
      setFormError(res.error);
      return;
    }
    setFormError(null);
    setCheckedDims(res.dims);
  };

  const handleSelectPreset = (preset: (typeof BOOK_SIZE_PRESETS)[number]) => {
    setHeightStr(preset.height);
    setWidthStr(preset.width);
    setDepthStr(preset.depth);
    const res = validateFitDims(preset.height, preset.width, preset.depth);
    if (res.ok) {
      setFormError(null);
      setCheckedDims(res.dims);
    }
  };

  const results = useMemo(
    () => evaluateBookstoreFit(shelves, placements, bookMap, checkedDims),
    [bookMap, checkedDims, placements, shelves]
  );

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
                onClick={() => handleSelectPreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {/* String-backed Dimensions Form validated on submit against BOOK_LIMITS */}
          <form onSubmit={handleSubmit} noValidate className="fit-form">
            <div className="form-dims-grid fit-dims-grid">
              <label className="form-field">
                <span>Height (cm)</span>
                <input
                  type="number"
                  inputMode="decimal"
                  className="mono"
                  step="0.1"
                  min={BOOK_LIMITS.heightMinCm}
                  max={BOOK_LIMITS.heightMaxCm}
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
                  min={BOOK_LIMITS.widthMinCm}
                  max={BOOK_LIMITS.widthMaxCm}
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
                  min={BOOK_LIMITS.depthMinCm}
                  max={BOOK_LIMITS.depthMaxCm}
                  value={depthStr}
                  onChange={(e) => setDepthStr(e.target.value)}
                />
              </label>
            </div>

            {formError && <p className="form-error">{formError}</p>}

            <button type="submit" className="btn btn--primary btn--sm fit-submit-btn">
              <Search size={13} />
              <span>Check Fit</span>
            </button>
          </form>

          {!formError && (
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
                      {formatCm(checkedDims.height)} × {formatCm(checkedDims.width)} ×{' '}
                      {formatCm(checkedDims.depth)} cm fits on{' '}
                      <strong>{fittingCount}</strong> of {results.length}{' '}
                      {results.length === 1 ? 'shelf' : 'shelves'}.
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
