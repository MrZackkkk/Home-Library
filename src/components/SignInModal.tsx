import React, { useEffect, useState } from 'react';
import { Loader2, Lock, X } from 'lucide-react';
import { ApiError, loginAdmin } from '../api/client';

interface SignInModalProps {
  adminPasswordConfigured: boolean;
  onAuthenticated: () => void | Promise<void>;
  onClose: () => void;
}

export const SignInModal: React.FC<SignInModalProps> = ({
  adminPasswordConfigured,
  onAuthenticated,
  onClose,
}) => {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setSubmitting(true);
    setError(null);
    try {
      await loginAdmin(password);
      setPassword('');
      await onAuthenticated();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Sign in failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Sign in"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card modal-card--narrow">
        <div className="modal-card__header">
          <div className="modal-card__title">
            <Lock size={16} />
            <h2>Sign In</h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close sign in dialog"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-card__body">
          <p className="modal-intro">
            Sign in with your library password to edit books, arrange shelves, and manage notes and loans.
          </p>

          {!adminPasswordConfigured && (
            <div className="drawer-error-banner">
              <strong>ADMIN_PASSWORD</strong> is not configured on the server. Set it in{' '}
              <code>.env</code> and restart.
            </div>
          )}

          <label className="form-field">
            <span>Password</span>
            <input
              type="password"
              placeholder="Enter library password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              autoFocus
              disabled={!adminPasswordConfigured || submitting}
            />
          </label>

          {error && <p className="form-error">{error}</p>}

          <div className="modal-card__footer modal-card__footer--end">
            <button type="button" className="btn btn--ghost" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn--primary"
              disabled={!adminPasswordConfigured || submitting || !password}
            >
              {submitting ? (
                <>
                  <Loader2 size={14} className="spin" />
                  <span>Signing in…</span>
                </>
              ) : (
                <span>Sign In</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
