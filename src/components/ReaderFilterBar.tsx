import React, { useState } from 'react';
import {
  HandHeart,
  LayoutGrid,
  List,
  Lock,
  MessageSquareText,
  Search,
  X,
} from 'lucide-react';
import { ApiError, loginAdmin } from '../api/client';
import type { StatusFilter } from '../hooks/useReaderLibrary';
import type { Shelf } from '../types';

export type ReaderView = 'shelves' | 'list';

interface ReaderFilterBarProps {
  view: ReaderView;
  onChangeView: (view: ReaderView) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  statusFilter: StatusFilter;
  onStatusChange: (status: StatusFilter) => void;
  shelfFilter: string;
  onShelfChange: (shelfId: string) => void;
  onlyHasNotes: boolean;
  onToggleHasNotes: () => void;
  onlyLoaned: boolean;
  onToggleLoaned: () => void;
  hasActiveFilters: boolean;
  onClearAll: () => void;
  shelves: Shelf[];
  unplacedCount: number;
  filteredCount: number;
  readingCount: number;
  finishedCount: number;
  loanedCount: number;
  privateFieldsHidden: boolean;
  onUnlocked: () => void;
}

export const ReaderFilterBar: React.FC<ReaderFilterBarProps> = ({
  view,
  onChangeView,
  searchQuery,
  onSearchChange,
  statusFilter,
  onStatusChange,
  shelfFilter,
  onShelfChange,
  onlyHasNotes,
  onToggleHasNotes,
  onlyLoaned,
  onToggleLoaned,
  hasActiveFilters,
  onClearAll,
  shelves,
  unplacedCount,
  filteredCount,
  readingCount,
  finishedCount,
  loanedCount,
  privateFieldsHidden,
  onUnlocked,
}) => {
  const [showUnlock, setShowUnlock] = useState(false);
  const [password, setPassword] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setUnlocking(true);
    setUnlockError(null);
    try {
      await loginAdmin(password);
      setPassword('');
      setShowUnlock(false);
      onUnlocked();
    } catch (err) {
      setUnlockError(err instanceof ApiError ? err.message : 'Invalid password');
    } finally {
      setUnlocking(false);
    }
  };

  return (
    <section className="reader-controls" aria-label="Search and filter books">
      {privateFieldsHidden && (
        <div className="reader-privacy-banner">
          <div className="reader-privacy-banner__row">
            <span className="reader-privacy-banner__msg">
              <Lock size={13} />
              <span>Private notes, borrower names, and edits are locked.</span>
            </span>
            <button
              type="button"
              className="btn btn--secondary btn--xs"
              onClick={() => setShowUnlock((v) => !v)}
            >
              {showUnlock ? 'Close' : 'Sign In'}
            </button>
          </div>
          {showUnlock && (
            <form onSubmit={handleUnlock} className="drawer-lock-form">
              <input
                type="password"
                placeholder="Enter password to view & edit notes/loans"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                autoFocus
              />
              <button
                type="submit"
                className="btn btn--primary btn--sm"
                disabled={unlocking || !password}
              >
                {unlocking ? 'Signing in…' : 'Unlock'}
              </button>
            </form>
          )}
          {unlockError && <p className="form-error">{unlockError}</p>}
        </div>
      )}

      <div className="reader-search-row">
        <div className="reader-search-box">
          <Search size={15} className="reader-search-box__icon" />
          <input
            type="search"
            placeholder={
              privateFieldsHidden
                ? 'Search book titles…'
                : 'Search titles, quotes, or notes…'
            }
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            aria-label="Search book titles and notes"
          />
          {searchQuery && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="reader-view-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'shelves'}
            className={`reader-view-tab ${view === 'shelves' ? 'active' : ''}`}
            onClick={() => onChangeView('shelves')}
          >
            <LayoutGrid size={14} />
            <span>Shelves</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'list'}
            className={`reader-view-tab ${view === 'list' ? 'active' : ''}`}
            onClick={() => onChangeView('list')}
          >
            <List size={14} />
            <span>Books</span>
            <span className="tab-count mono">{filteredCount}</span>
          </button>
        </div>
      </div>

      {/* Filter Chips Row 1: Reading Status & Special Filters */}
      <div className="filter-chips-scroll">
        {(
          [
            { value: 'all', label: 'All' },
            {
              value: 'reading',
              label: `Reading${readingCount ? ` (${readingCount})` : ''}`,
            },
            {
              value: 'finished',
              label: `Finished${finishedCount ? ` (${finishedCount})` : ''}`,
            },
            { value: 'unread', label: 'Unread' },
          ] as { value: StatusFilter; label: string }[]
        ).map((chip) => (
          <button
            key={chip.value}
            type="button"
            className={`filter-chip ${statusFilter === chip.value ? 'active' : ''}`}
            onClick={() => onStatusChange(chip.value)}
          >
            {chip.label}
          </button>
        ))}

        {!privateFieldsHidden && (
          <>
            <span className="filter-chip-divider" aria-hidden="true" />

            <button
              type="button"
              className={`filter-chip ${onlyHasNotes ? 'active filter-chip--accent' : ''}`}
              onClick={onToggleHasNotes}
            >
              <MessageSquareText size={12} />
              <span>Has Notes</span>
            </button>

            <button
              type="button"
              className={`filter-chip ${onlyLoaned ? 'active filter-chip--warn' : ''}`}
              onClick={onToggleLoaned}
            >
              <HandHeart size={12} />
              <span>Loaned Out{loanedCount ? ` (${loanedCount})` : ''}</span>
            </button>
          </>
        )}
      </div>

      {/* Filter Chips Row 2: Shelves */}
      <div className="filter-chips-scroll">
        <button
          type="button"
          className={`filter-chip filter-chip--subtle ${
            shelfFilter === 'all' ? 'active' : ''
          }`}
          onClick={() => onShelfChange('all')}
        >
          All Shelves
        </button>
        {shelves.map((shelf) => (
          <button
            key={shelf.id}
            type="button"
            className={`filter-chip filter-chip--subtle ${
              shelfFilter === shelf.id ? 'active' : ''
            }`}
            onClick={() => onShelfChange(shelf.id)}
          >
            {shelf.name}
          </button>
        ))}
        {unplacedCount > 0 && (
          <button
            type="button"
            className={`filter-chip filter-chip--subtle ${
              shelfFilter === 'unplaced' ? 'active' : ''
            }`}
            onClick={() => {
              onShelfChange('unplaced');
              onChangeView('list');
            }}
          >
            Unplaced ({unplacedCount})
          </button>
        )}

        {hasActiveFilters && (
          <button
            type="button"
            className="filter-chip filter-chip--clear"
            onClick={onClearAll}
          >
            <X size={11} />
            <span>Reset</span>
          </button>
        )}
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
