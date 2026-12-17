import React, { useState } from 'react';
import { ArrowLeft, Loader2, Lock, Shield } from 'lucide-react';
import { ApiError, loginAdmin } from '../api/client';

interface AdminLoginProps {
  adminPasswordConfigured: boolean;
  initialError?: string | null;
  onAuthenticated: () => void;
  onBackToLibrary: () => void;
}

export const AdminLogin: React.FC<AdminLoginProps> = ({
  adminPasswordConfigured,
  initialError,
  onAuthenticated,
  onBackToLibrary,
}) => {
  const [passwordInput, setPasswordInput] = useState('');
  const [loginError, setLoginError] = useState<string | null>(initialError ?? null);
  const [loggingIn, setLoggingIn] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput) return;
    setLoggingIn(true);
    setLoginError(null);
    try {
      await loginAdmin(passwordInput);
      setPasswordInput('');
      onAuthenticated();
    } catch (err) {
      setLoginError(
        err instanceof ApiError ? err.message : 'Login failed. Please try again.'
      );
    } finally {
      setLoggingIn(false);
    }
  };

  return (
    <div className="admin-auth-page">
      <div className="admin-login-card">
        <div className="admin-login-card__brand">
          <div className="brand-mark brand-mark--lg">
            <Shield size={22} />
          </div>
          <div>
            <h1 className="admin-login-title">Admin Studio</h1>
            <p className="admin-login-sub">
              Sign in to edit books, arrange shelves, and manage backups.
            </p>
          </div>
        </div>

        {!adminPasswordConfigured && (
          <div className="drawer-error-banner">
            <strong>ADMIN_PASSWORD</strong> is not configured on the server. Set it in{' '}
            <code>.env</code> and restart.
          </div>
        )}

        <form onSubmit={handleSubmit} className="admin-login-form">
          <label className="form-field">
            <span>Admin Password</span>
            <input
              type="password"
              placeholder="Enter admin password"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              autoComplete="current-password"
              autoFocus
              disabled={!adminPasswordConfigured || loggingIn}
            />
          </label>

          {loginError && <p className="form-error">{loginError}</p>}

          <button
            type="submit"
            className="btn btn--primary btn--full"
            disabled={!adminPasswordConfigured || loggingIn || !passwordInput}
          >
            {loggingIn ? (
              <>
                <Loader2 size={14} className="spin" />
                <span>Signing in…</span>
              </>
            ) : (
              <>
                <Lock size={14} />
                <span>Sign In to Admin Studio</span>
              </>
            )}
          </button>
        </form>

        <div className="admin-login-footer">
          <a
            href="/"
            className="btn btn--ghost btn--sm"
            onClick={(e) => {
              e.preventDefault();
              onBackToLibrary();
            }}
          >
            <ArrowLeft size={14} />
            <span>Back to Library</span>
          </a>
        </div>
      </div>
    </div>
  );
};
