import React from 'react';
import {
  LayoutGrid,
  List,
  MessageSquareText,
  Ruler,
  Search,
  X,
} from 'lucide-react';
import type { StatusFilter } from '../hooks/useLibraryWorkspace';
import { StatusMarkerGlyph } from './StatusMarkerGlyph';

export type WorkspaceView = 'shelves' | 'list';

interface ReaderFilterBarProps {
  view: WorkspaceView;
  onChangeView: (view: WorkspaceView) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  statusFilter: StatusFilter;
  onStatusChange: (status: StatusFilter) => void;
  onlyHasNotes: boolean;
  onToggleHasNotes: () => void;
  onlyLoaned: boolean;
  onToggleLoaned: () => void;
  hasActiveFilters: boolean;
  onClearAll: () => void;
  showMeasurements: boolean;
  onToggleMeasurements: () => void;
  filteredCount: number;
  readingCount: number;
  finishedCount: number;
  loanedCount: number;
  privateFieldsHidden: boolean;
}

export const ReaderFilterBar: React.FC<ReaderFilterBarProps> = ({
  view,
  onChangeView,
  searchQuery,
  onSearchChange,
  statusFilter,
  onStatusChange,
  onlyHasNotes,
  onToggleHasNotes,
  onlyLoaned,
  onToggleLoaned,
  hasActiveFilters,
  onClearAll,
  showMeasurements,
  onToggleMeasurements,
  filteredCount,
  readingCount,
  finishedCount,
  loanedCount,
  privateFieldsHidden,
}) => {
  return (
    <section className="reader-controls" aria-label="Search and filter books">
      <div className="reader-toolbar">
        {/* Search Input */}
        <div className="reader-search-box">
          <Search size={14} className="reader-search-box__icon" />
          <input
            type="search"
            placeholder={
              privateFieldsHidden
                ? 'Search books…'
                : 'Search titles, quotes, or notes…'
            }
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            aria-label="Search book titles and notes"
          />
          {searchQuery && (
            <button
              type="button"
              className="icon-btn icon-btn--xs"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
            >
              <X size={13} />
            </button>
          )}
        </div>

        {/* Reading-Status Filter Pills (doubling as built-in legend) */}
        <div className="filter-chips-scroll reader-status-pills" aria-label="Filter by reading status">
          <button
            type="button"
            className={`filter-chip ${statusFilter === 'all' ? 'active' : ''}`}
            aria-pressed={statusFilter === 'all'}
            onClick={() => onStatusChange('all')}
          >
            All
          </button>

          <button
            type="button"
            className={`filter-chip filter-chip--reading ${
              statusFilter === 'reading' ? 'active' : ''
            }`}
            aria-pressed={statusFilter === 'reading'}
            onClick={() => onStatusChange('reading')}
          >
            <StatusMarkerGlyph kind="reading" size={11} />
            <span>Reading{readingCount ? ` (${readingCount})` : ''}</span>
          </button>

          <button
            type="button"
            className={`filter-chip filter-chip--finished ${
              statusFilter === 'finished' ? 'active' : ''
            }`}
            aria-pressed={statusFilter === 'finished'}
            onClick={() => onStatusChange('finished')}
          >
            <StatusMarkerGlyph kind="finished" size={11} />
            <span>Finished{finishedCount ? ` (${finishedCount})` : ''}</span>
          </button>

          <button
            type="button"
            className={`filter-chip ${statusFilter === 'unread' ? 'active' : ''}`}
            aria-pressed={statusFilter === 'unread'}
            onClick={() => onStatusChange('unread')}
          >
            Unread
          </button>

          {!privateFieldsHidden && (
            <>
              <span className="filter-chip-divider" aria-hidden="true" />

              <button
                type="button"
                className={`filter-chip ${onlyHasNotes ? 'active filter-chip--accent' : ''}`}
                aria-pressed={onlyHasNotes}
                onClick={onToggleHasNotes}
              >
                <MessageSquareText size={12} />
                <span>Notes</span>
              </button>

              <button
                type="button"
                className={`filter-chip ${onlyLoaned ? 'active filter-chip--warn' : ''}`}
                aria-pressed={onlyLoaned}
                onClick={onToggleLoaned}
              >
                <StatusMarkerGlyph kind="loaned" size={11} />
                <span>Loaned{loanedCount ? ` (${loanedCount})` : ''}</span>
              </button>
            </>
          )}

          {hasActiveFilters && (
            <button
              type="button"
              className="filter-chip filter-chip--clear"
              onClick={onClearAll}
              title="Clear active filters"
            >
              <X size={11} />
              <span>Reset</span>
            </button>
          )}
        </div>

        {/* Right Controls: Measurements Toggle + View Switcher */}
        <div className="reader-toolbar__right">
          {view === 'shelves' && (
            <button
              type="button"
              className={`measurements-toggle ${showMeasurements ? 'active' : ''}`}
              aria-pressed={showMeasurements}
              onClick={onToggleMeasurements}
              title="Toggle centimeter rulers, gridlines, zoom, and clearance metrics"
            >
              <Ruler size={13} />
              <span>Measurements</span>
            </button>
          )}

          <div className="reader-view-tabs" role="tablist" aria-label="Library view">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'shelves'}
              className={`reader-view-tab ${view === 'shelves' ? 'active' : ''}`}
              onClick={() => onChangeView('shelves')}
            >
              <LayoutGrid size={13} />
              <span>Shelves</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'list'}
              className={`reader-view-tab ${view === 'list' ? 'active' : ''}`}
              onClick={() => onChangeView('list')}
            >
              <List size={13} />
              <span>Books</span>
              <span className="tab-count mono">{filteredCount}</span>
            </button>
          </div>
        </div>
      </div>

      {searchQuery.trim() && view === 'shelves' && (
        <div className="reader-search-banner">
          <span>
            Showing <strong>{filteredCount}</strong>{' '}
            {filteredCount === 1 ? 'match' : 'matches'} for “{searchQuery.trim()}”
          </span>
          <button
            type="button"
            className="btn btn--ghost btn--xs"
            onClick={() => onChangeView('list')}
          >
            View snippets in Books →
          </button>
        </div>
      )}
    </section>
  );
};
