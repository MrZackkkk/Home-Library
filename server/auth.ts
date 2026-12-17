import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export const SESSION_COOKIE_NAME = 'shelfscale_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// Ephemeral fallback secret if SESSION_SECRET is omitted (still cryptographically random per boot)
let cachedSecret: string | null = null;

function getSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length > 0) {
    return process.env.SESSION_SECRET.trim();
  }
  if (!cachedSecret) {
    cachedSecret = crypto.randomBytes(32).toString('hex');
    console.warn(
      '[Auth] SESSION_SECRET is not set. Using a random per-process secret (sessions will reset on restart).'
    );
  }
  return cachedSecret;
}

export function getAdminPassword(): string {
  return process.env.ADMIN_PASSWORD ?? '';
}

export function isProtectUserWritesEnabled(): boolean {
  const val = (process.env.PROTECT_USER_WRITES ?? 'false').trim().toLowerCase();
  return val === 'true' || val === '1' || val === 'yes';
}

interface SessionPayload {
  role: 'admin';
  jti: string;
  iat: number;
  exp: number;
}

// Track explicitly logged-out token IDs until their natural expiration
const revokedTokens = new Map<string, number>();

function pruneRevokedTokens(): void {
  const now = Date.now();
  for (const [jti, exp] of revokedTokens.entries()) {
    if (exp <= now) revokedTokens.delete(jti);
  }
}

function sign(data: string): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(data)
    .digest('base64url');
}

export function createSessionToken(): string {
  const now = Date.now();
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

export function verifySessionToken(token: unknown): SessionPayload | null {
  if (typeof token !== 'string' || !token.includes('.')) return null;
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
    if (payload.role !== 'admin' || typeof payload.exp !== 'number' || typeof payload.jti !== 'string') {
      return null;
    }
    if (payload.exp <= Date.now()) {
      return null;
    }
    pruneRevokedTokens();
    if (revokedTokens.has(payload.jti)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: unknown): void {
  const payload = verifySessionToken(token);
  if (payload) {
    revokedTokens.set(payload.jti, payload.exp);
  }
}

export function verifyAdminPassword(candidate: string): boolean {
  const expected = getAdminPassword();
  if (!expected) return false;
  const a = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}

export function isRequestAuthenticated(req: Request): boolean {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  return verifySessionToken(token) !== null;
}

export function shouldUseSecureCookie(req: Request): boolean {
  const override = (process.env.COOKIE_SECURE ?? 'auto').trim().toLowerCase();
  if (override === 'true' || override === '1') return true;
  if (override === 'false' || override === '0') return false;
  return Boolean(req.secure || req.get('x-forwarded-proto') === 'https');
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

// Lightweight in-memory rate limiter for /api/auth/login
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 20;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

export function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return { allowed: true };
  }
  if (entry.count >= MAX_LOGIN_ATTEMPTS) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((entry.resetAt - now) / 1000),
    };
  }
  entry.count += 1;
  return { allowed: true };
}

export function resetLoginRateLimit(ip: string): void {
  loginAttempts.delete(ip);
}

/**
 * Strict Admin middleware — ALWAYS requires a valid signed session cookie.
 */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!isRequestAuthenticated(req)) {
    res.status(401).json({ error: 'Admin authentication required' });
    return;
  }
  next();
}

/**
 * Reader write middleware — open by default, enforced when PROTECT_USER_WRITES=true.
 */
export function requireUserWriteAuth(req: Request, res: Response, next: NextFunction): void {
  if (isProtectUserWritesEnabled() && !isRequestAuthenticated(req)) {
    res.status(401).json({
      error: 'Authentication required to modify notes, reading status, or loans',
      protectUserWrites: true,
    });
    return;
  }
  next();
}
