import React, { useRef } from 'react';
import {
  AlertCircle,
  BookMarked,
  Check,
  Database,
  Download,
  ExternalLink,
  Loader2,
  LogOut,
  Maximize,
  Redo2,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { DEFAULT_PX_PER_CM, MAX_PX_PER_CM, MIN_PX_PER_CM } from '../engine/defaults';
import type { AdminLoadState, AdminSaveStatus } from '../hooks/useAdminStudio';

interface AdminHeaderProps {
  pxPerCm: number;
  setPxPerCm: React.Dispatch<React.SetStateAction<number>>;
  onZoomFit: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  actionsDisabled: boolean;
  loadState: AdminLoadState;
  saveStatus: AdminSaveStatus;
  revision: number;
  onEditShelves: () => void;
  onOpenTrash: () => void;
  onExport: () => void;
  onImportFile: (file: File) => void;
  onViewLibrary: () => void;
  onLogout: () => void;
}

export const AdminHeader: React.FC<AdminHeaderProps> = React.memo(({
  pxPerCm,
  setPxPerCm,
  onZoomFit,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  actionsDisabled,
  loadState,
  saveStatus,
  revision,
  onEditShelves,
  onOpenTrash,
  onExport,
  onImportFile,
  onViewLibrary,
  onLogout,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const zoomPercent = Math.round((pxPerCm / DEFAULT_PX_PER_CM) * 100);

  return (
    <header className="topbar">
      <div className="topbar__brand">
        <div className="brand-mark">
          <BookMarked size={18} />
        </div>
        <div>
          <div className="brand-title-row">
            <h1 className="brand-title">ShelfScale 2D</h1>
            <span className="admin-badge">Admin</span>
          </div>
          <span className="brand-sub">Catalog &amp; Shelf Layout Studio</span>
        </div>
      </div>

      {/* Zoom / Real-World Scale Controls */}
      <div
        className="topbar__group topbar__zoom"
        title="Shared real-world scale across all shelves"
      >
        <button
          type="button"
          className="icon-btn"
          disabled={pxPerCm <= MIN_PX_PER_CM}
          onClick={() => setPxPerCm((v) => Math.max(MIN_PX_PER_CM, v - 2))}
          title="Zoom out"
          aria-label="Zoom out"
        >
          <ZoomOut size={15} />
        </button>

        <button
          type="button"
          className="zoom-readout mono"
          onClick={() => setPxPerCm(DEFAULT_PX_PER_CM)}
          title="Click to reset to default 100% (1 cm = 16 px)"
        >
          <span>{zoomPercent}%</span>
          <span className="zoom-readout__scale">1cm = {pxPerCm}px</span>
        </button>

        <button
          type="button"
          className="icon-btn"
          disabled={pxPerCm >= MAX_PX_PER_CM}
          onClick={() => setPxPerCm((v) => Math.min(MAX_PX_PER_CM, v + 2))}
          title="Zoom in"
          aria-label="Zoom in"
        >
          <ZoomIn size={15} />
        </button>

        <button
          type="button"
          className="btn btn--ghost btn--xs"
          onClick={onZoomFit}
          title="Fit widest shelf to viewport"
        >
          <Maximize size={12} />
          <span>Fit</span>
        </button>
      </div>

      {/* Actions */}
      <div className="topbar__actions">
        <div className="topbar__group">
          <button
            type="button"
            className="icon-btn"
            disabled={!canUndo}
            onClick={onUndo}
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={!canRedo}
            onClick={onRedo}
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
          >
            <Redo2 size={15} />
          </button>
        </div>

        <button
          type="button"
          className="btn btn--secondary btn--sm"
          disabled={actionsDisabled}
          onClick={onEditShelves}
        >
          <SlidersHorizontal size={14} />
          <span>Edit Shelves</span>
        </button>

        <button
          type="button"
          className="btn btn--ghost btn--sm"
          disabled={actionsDisabled}
          onClick={onOpenTrash}
          title="View soft-deleted books to restore or permanently purge"
        >
          <Trash2 size={14} />
          <span>Trash</span>
        </button>

        <div className="topbar__group">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={loadState !== 'ready'}
            onClick={onExport}
            title="Download full database JSON backup (includes notes & statuses)"
          >
            <Download size={14} />
            <span>Export</span>
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            disabled={actionsDisabled}
            onClick={() => fileInputRef.current?.click()}
            title="Restore full database from JSON backup"
          >
            <Upload size={14} />
            <span>Import</span>
          </button>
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

        {/* SQLite Persistence & Revision Pill */}
        <div
          className={`save-pill save-pill--${saveStatus}`}
          title={`Persisted in SQLite (revision #${revision})`}
        >
          {saveStatus === 'saving' && (
            <>
              <Loader2 size={12} className="spin" />
              <span>Saving…</span>
            </>
          )}
          {saveStatus === 'saved' && (
            <>
              <Check size={12} />
              <span className="mono">SQLite · r{revision}</span>
            </>
          )}
          {saveStatus === 'error' && (
            <>
              <AlertCircle size={12} />
              <span>Sync error</span>
            </>
          )}
          {saveStatus === 'idle' && (
            <>
              <Database size={12} />
              <span className="mono">{loadState === 'ready' ? `r${revision}` : 'Loading…'}</span>
            </>
          )}
        </div>

        <a
          href="/"
          className="btn btn--secondary btn--sm"
          onClick={(e) => {
            e.preventDefault();
            onViewLibrary();
          }}
          title="Open mobile reader view (/)"
        >
          <ExternalLink size={13} />
          <span>View Library</span>
        </a>

        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={onLogout}
          title="Sign out of Admin Studio"
        >
          <LogOut size={14} />
          <span>Logout</span>
        </button>
      </div>
    </header>
  );
});
