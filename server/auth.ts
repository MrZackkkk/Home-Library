import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { NextFunction, Request, Response } from 'express';
import {
  getAdminPassword,
  getSessionSecret,
  isProtectUserWritesEnabled,
} from './config.js';

export const SESSION_COOKIE_NAME = 'shelfscale_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const REVOKED_PRUNE_INTERVAL_MS = 60 * 1000;

interface SessionPayload {
  role: 'admin';
  jti: string;
  iat: number;
  exp: number;
}

// Track last prune timestamp per DB instance to avoid unnecessary DELETE writes on every read
const lastRevokedPruneByDb = new WeakMap<Database.Database, number>();

export function pruneExpiredRevokedTokens(
  db: Database.Database,
  now = Date.now()
): number {
  const res = db.prepare('DELETE FROM revoked_tokens WHERE expires_at <= ?').run(now);
  lastRevokedPruneByDb.set(db, now);
  return res.changes;
}

function isTokenRevokedInDb(
  db: Database.Database,
  jti: string,
  now = Date.now()
): boolean {
  const lastPruned = lastRevokedPruneByDb.get(db) ?? 0;
  if (now - lastPruned >= REVOKED_PRUNE_INTERVAL_MS) {
    pruneExpiredRevokedTokens(db, now);
  }
  const row = db
    .prepare('SELECT 1 FROM revoked_tokens WHERE jti = ? AND expires_at > ?')
    .get(jti, now);
  return Boolean(row);
}

function sign(data: string): string {
  const secret = getSessionSecret();
  if (!secret) {
    throw new Error('SESSION_SECRET is not configured');
  }
  return crypto.createHmac('sha256', secret).update(data).digest('base64url');
}

export function createSessionToken(now = Date.now()): string {
  const payload: SessionPayload = {
    role: 'admin',
    jti: crypto.randomBytes(16).toString('hex'),
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = sign(encoded);
  return `${encoded}.${signature}`;
}

export function verifySessionToken(
  token: unknown,
  db?: Database.Database,
  now = Date.now()
): SessionPayload | null {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  if (!getSessionSecret()) return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expected = sign(encoded);
  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as SessionPayload;
    if (
      payload.role !== 'admin' ||
      typeof payload.exp !== 'number' ||
      typeof payload.jti !== 'string'
    ) {
      return null;
    }
    if (payload.exp <= now) {
      return null;
    }
    if (db && isTokenRevokedInDb(db, payload.jti, now)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function revokeSessionToken(
  token: unknown,
  db?: Database.Database,
  now = Date.now()
): boolean {
  const payload = verifySessionToken(token, db, now);
  if (!payload || !db) return false;
  db.prepare(
    `INSERT INTO revoked_tokens (jti, expires_at) VALUES (?, ?)
     ON CONFLICT(jti) DO UPDATE SET expires_at = excluded.expires_at`
  ).run(payload.jti, payload.exp);
  pruneExpiredRevokedTokens(db, now);
  return true;
}

export function verifyAdminPassword(candidate: string): boolean {
  const expected = getAdminPassword();
  if (!expected) return false;
  const a = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

export function isRequestAuthenticated(req: Request, db?: Database.Database): boolean {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  return verifySessionToken(token, db) !== null;
}

export function shouldUseSecureCookie(req: Request): boolean {
  const override = (process.env.COOKIE_SECURE ?? 'auto').trim().toLowerCase();
  if (override === 'true' || override === '1') return true;
  if (override === 'false' || override === '0') return false;
  return Boolean(req.secure);
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(req),
    path: '/',
    maxAge: SESSION_TTL_MS,
  });
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(req),
    path: '/',
  });
}

function parseUrlHost(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).host.toLowerCase();
  } catch {
    return null;
  }
}

function isLocalDevHost(host: string): boolean {
  return (
    host.startsWith('localhost:') ||
    host === 'localhost' ||
    host.startsWith('127.0.0.1:') ||
    host === '127.0.0.1' ||
    host.startsWith('[::1]:')
  );
}

/**
 * CSRF protection for cookie-authenticated state-changing endpoints such as POST /api/auth/logout.
 * Enforces same-origin via Origin / Referer matching against the request Host, or requires a
 * custom non-simple header (`X-Requested-With`) when both Origin and Referer are omitted.
 */
export function requireSameOriginCsrf(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const secFetchSite = (req.get('sec-fetch-site') ?? '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    res.status(403).json({ error: 'Cross-site request blocked (CSRF check failed)' });
    return;
  }

  const expectedHost = (req.get('host') ?? '').trim().toLowerCase();
  const origin = req.get('origin');
  const referer = req.get('referer');
  const hasCustomHeader = Boolean((req.get('x-requested-with') ?? '').trim());

  if (origin) {
    const originHost = parseUrlHost(origin);
    if (originHost && expectedHost && originHost === expectedHost) {
      next();
      return;
    }
    // Allow Vite dev proxy (localhost:5173 -> 127.0.0.1:3000) outside production when custom header is sent
    if (
      process.env.NODE_ENV !== 'production' &&
      hasCustomHeader &&
      originHost &&
      expectedHost &&
      isLocalDevHost(originHost) &&
      isLocalDevHost(expectedHost)
    ) {
      next();
      return;
    }
    res.status(403).json({ error: 'Origin mismatch (CSRF check failed)' });
    return;
  }

  if (referer) {
    const refererHost = parseUrlHost(referer);
    if (refererHost && expectedHost && refererHost === expectedHost) {
      next();
      return;
    }
    res.status(403).json({ error: 'Referer mismatch (CSRF check failed)' });
    return;
  }

  if (hasCustomHeader) {
    next();
    return;
  }

  res.status(403).json({
    error: 'Missing Origin/Referer or X-Requested-With header (CSRF check failed)',
  });
}

// Per-instance bounded login rate limiter with periodic expiration pruning
export interface LoginRateLimiter {
  check(ip: string): { allowed: boolean; retryAfterSec?: number };
  reset(ip: string): void;
  prune(): number;
  size(): number;
}

export function createLoginRateLimiter(options?: {
  windowMs?: number;
  maxAttempts?: number;
  maxEntries?: number;
  pruneIntervalMs?: number;
  now?: () => number;
}): LoginRateLimiter {
  const windowMs = options?.windowMs ?? 15 * 60 * 1000;
  const maxAttempts = options?.maxAttempts ?? 20;
  const maxEntries = Math.max(1, options?.maxEntries ?? 10_000);
  const pruneIntervalMs = Math.max(0, options?.pruneIntervalMs ?? 60 * 1000);
  const getNow = options?.now ?? (() => Date.now());

  const attempts = new Map<string, { count: number; resetAt: number }>();
  let lastPruneAt = getNow();

  const prune = (): number => {
    const now = getNow();
    let removed = 0;
    for (const [key, entry] of attempts.entries()) {
      if (entry.resetAt <= now) {
        attempts.delete(key);
        removed += 1;
      }
    }
    lastPruneAt = now;
    return removed;
  };

  const enforceBound = (): void => {
    if (attempts.size < maxEntries) return;
    prune();
    while (attempts.size >= maxEntries) {
      const oldestKey = attempts.keys().next().value;
      if (oldestKey === undefined) break;
      attempts.delete(oldestKey);
    }
  };

  return {
    check(ip: string) {
      const now = getNow();
      if (now - lastPruneAt >= pruneIntervalMs) {
        prune();
      }
      const entry = attempts.get(ip);
      if (!entry || entry.resetAt <= now) {
        if (entry) attempts.delete(ip);
        enforceBound();
        attempts.set(ip, { count: 1, resetAt: now + windowMs });
        return { allowed: true };
      }
      if (entry.count >= maxAttempts) {
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
        };
      }
      entry.count += 1;
      return { allowed: true };
    },
    reset(ip: string) {
      attempts.delete(ip);
    },
    prune,
    size() {
      return attempts.size;
    },
  };
}

/**
 * Strict Admin middleware — ALWAYS requires a valid, non-revoked signed session cookie.
 */
export function createRequireAdmin(db: Database.Database) {
  return function requireAdmin(req: Request, res: Response, next: NextFunction): void {
    if (!isRequestAuthenticated(req, db)) {
      res.status(401).json({ error: 'Admin authentication required' });
      return;
    }
    next();
  };
}

/**
 * Reader write middleware — fail-closed by default (PROTECT_USER_WRITES=true).
 */
export function createRequireUserWriteAuth(db: Database.Database) {
  return function requireUserWriteAuth(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    if (isProtectUserWritesEnabled() && !isRequestAuthenticated(req, db)) {
      res.status(401).json({
        error: 'Authentication required to modify notes, reading status, or loans',
        protectUserWrites: true,
      });
      return;
    }
    next();
  };
}
