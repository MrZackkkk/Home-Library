import React, { useEffect, useRef, useState } from 'react';
import {
  BookMarked,
  Check,
  Download,
  Lock,
  LogOut,
  Maximize,
  MoreHorizontal,
  Pencil,
  Redo2,
  Ruler,
  SlidersHorizontal,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { DEFAULT_PX_PER_CM, MAX_PX_PER_CM, MIN_PX_PER_CM } from '../engine/defaults';

interface WorkspaceHeaderProps {
  authenticated: boolean;
  editMode: boolean;
  showZoom: boolean;
  pxPerCm: number;
  setPxPerCm: React.Dispatch<React.SetStateAction<number>>;
  onManualZoom?: () => void;
  onZoomFit: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  actionsDisabled: boolean;
  onToggleEditMode: () => void;
  onOpenFitCheck: () => void;
  onOpenSignIn: () => void;
  onEditShelves: () => void;
  onExport: () => void;
  onImportFile: (file: File) => void;
  onSignOut: () => void;
}

export const WorkspaceHeader: React.FC<WorkspaceHeaderProps> = React.memo(({
  authenticated,
  editMode,
  showZoom,
  pxPerCm,
  setPxPerCm,
  onManualZoom,
  onZoomFit,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  actionsDisabled,
  onToggleEditMode,
  onOpenFitCheck,
  onOpenSignIn,
  onEditShelves,
  onExport,
  onImportFile,
  onSignOut,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const zoomPercent = Math.round((pxPerCm / DEFAULT_PX_PER_CM) * 100);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  return (
    <header className="topbar">
      <div className={`topbar__inner ${editMode ? 'topbar__inner--wide' : ''}`}>
        <div className="topbar__brand">
          <div className="brand-mark">
            <BookMarked size={17} />
          </div>
          <h1 className="brand-title">ShelfScale</h1>
        </div>

        {showZoom && (
          <div className="topbar__group topbar__zoom" aria-label="Zoom controls">
            <button
              type="button"
              className="icon-btn"
              disabled={pxPerCm <= MIN_PX_PER_CM}
              onClick={() => {
                onManualZoom?.();
                setPxPerCm((v) => Math.max(MIN_PX_PER_CM, v - 2));
              }}
              title="Zoom out"
              aria-label="Zoom out"
            >
              <ZoomOut size={15} />
            </button>

            <button
              type="button"
              className="zoom-readout zoom-readout--compact mono"
              onClick={() => {
                onManualZoom?.();
                setPxPerCm(DEFAULT_PX_PER_CM);
              }}
              title="Reset zoom to 100%"
              aria-label={`Zoom ${zoomPercent}%, click to reset`}
            >
              {zoomPercent}%
            </button>

            <button
              type="button"
              className="icon-btn"
              disabled={pxPerCm >= MAX_PX_PER_CM}
              onClick={() => {
                onManualZoom?.();
                setPxPerCm((v) => Math.min(MAX_PX_PER_CM, v + 2));
              }}
              title="Zoom in"
              aria-label="Zoom in"
            >
              <ZoomIn size={15} />
            </button>

            <button
              type="button"
              className="btn btn--ghost btn--xs"
              onClick={onZoomFit}
              title="Fit shelves to viewport"
            >
              <Maximize size={12} />
              <span>Fit</span>
            </button>
          </div>
        )}

        <div className="topbar__actions">
          {authenticated && editMode && (
            <div className="topbar__group" aria-label="History controls">
              <button
                type="button"
                className="icon-btn"
                disabled={!canUndo || actionsDisabled}
                onClick={onUndo}
                title="Undo"
                aria-label="Undo"
              >
                <Undo2 size={15} />
              </button>
              <button
                type="button"
                className="icon-btn"
                disabled={!canRedo || actionsDisabled}
                onClick={onRedo}
                title="Redo"
                aria-label="Redo"
              >
                <Redo2 size={15} />
              </button>
            </div>
          )}

          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={onOpenFitCheck}
            title="Check if a book fits on your shelves"
          >
            <Ruler size={14} />
            <span className="topbar__label">Fit Check</span>
          </button>

          {authenticated ? (
            <>
              <button
                type="button"
                className={`btn btn--sm ${editMode ? 'btn--primary' : 'btn--secondary'}`}
                disabled={actionsDisabled}
                onClick={onToggleEditMode}
                aria-pressed={editMode}
              >
                {editMode ? <Check size={14} /> : <Pencil size={14} />}
                <span>{editMode ? 'Done' : 'Edit Mode'}</span>
              </button>

              <div className="overflow-menu" ref={menuRef}>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-label="More actions"
                  title="More actions"
                >
                  <MoreHorizontal size={16} />
                </button>

                {menuOpen && (
                  <div className="overflow-menu__panel" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="overflow-menu__item"
                      disabled={actionsDisabled}
                      onClick={() => {
                        setMenuOpen(false);
                        onEditShelves();
                      }}
                    >
                      <SlidersHorizontal size={14} />
                      <span>Edit Shelves</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      className="overflow-menu__item"
                      disabled={actionsDisabled}
                      onClick={() => {
                        setMenuOpen(false);
                        onExport();
                      }}
                    >
                      <Download size={14} />
                      <span>Export JSON</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      className="overflow-menu__item"
                      disabled={actionsDisabled}
                      onClick={() => {
                        setMenuOpen(false);
                        fileInputRef.current?.click();
                      }}
                    >
                      <Upload size={14} />
                      <span>Import JSON</span>
                    </button>

                    <div className="overflow-menu__divider" role="separator" />

                    <button
                      type="button"
                      role="menuitem"
                      className="overflow-menu__item overflow-menu__item--danger"
                      onClick={() => {
                        setMenuOpen(false);
                        onSignOut();
                      }}
                    >
                      <LogOut size={14} />
                      <span>Sign Out</span>
                    </button>
                  </div>
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) onImportFile(file);
                  }}
                />
              </div>
            </>
          ) : (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={onOpenSignIn}
            >
              <Lock size={14} />
              <span>Sign In</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
});
