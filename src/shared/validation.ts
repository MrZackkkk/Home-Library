/**
 * Single source of truth for book catalog validation limits, shared across client and server.
 */
export const BOOK_LIMITS = {
  titleMinLength: 1,
  titleMaxLength: 200,
  heightMinCm: 0.1,
  heightMaxCm: 120,
  widthMinCm: 0.1,
  widthMaxCm: 60,
  depthMinCm: 0.1,
  depthMaxCm: 100,
} as const;
