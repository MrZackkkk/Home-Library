import crypto from 'node:crypto';
import type { NoteType, ReadingStatus } from '../types.js';

const ISO_CALENDAR_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function generateServerId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function normalizeHex(input: unknown): string {
  if (typeof input !== 'string') return '#3A4E8C';
  const trimmed = input.trim();
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  if (/^#[0-9A-Fa-f]{6}$/.test(withHash)) {
    return withHash.toUpperCase();
  }
  if (/^#[0-9A-Fa-f]{3}$/.test(withHash)) {
    const [, r, g, b] = withHash;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return '#3A4E8C';
}

export function normalizeReadingStatus(value: unknown): ReadingStatus {
  if (value === 'reading' || value === 'finished' || value === 'unread') {
    return value;
  }
  return 'unread';
}

export function normalizeNoteType(value: unknown): NoteType {
  if (value === 'quote' || value === 'thought' || value === 'note') {
    return value;
  }
  return 'note';
}

/**
 * Strictly validates ISO calendar date syntax (YYYY-MM-DD) and verifies it is a real calendar date
 * (e.g., rejects 2026-02-30, 2026-02-29, 2026-13-01, arbitrary strings).
 * Returns null for empty/null/undefined or invalid dates.
 */
export function normalizeOptionalDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const match = ISO_CALENDAR_DATE_RE.exec(trimmed);
  if (!match) return null;

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }

  return trimmed;
}

/**
 * Strict parser for API write endpoints: rejects malformed or impossible calendar dates with an Error.
 */
export function parseStrictOptionalDate(value: unknown, fieldName: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const normalized = normalizeOptionalDate(value);
  if (normalized === null) {
    throw new Error(`Invalid ${fieldName}: expected a valid calendar date in YYYY-MM-DD format`);
  }
  return normalized;
}

export function normalizeOptionalText(value: unknown, maxLen = 120): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value).slice(0, maxLen);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : null;
}
