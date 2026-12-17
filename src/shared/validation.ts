/**
 * Single source of truth for book and shelf validation limits, shared across client and server.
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

export const SHELF_LIMITS = {
  nameMinLength: 1,
  nameMaxLength: 80,
  rectWidthMinCm: 5,
  rectWidthMaxCm: 300,
  rectHeightMinCm: 5,
  rectHeightMaxCm: 200,
  depthMinCm: 5,
  depthMaxCm: 100,
  lTotalWidthMinCm: 10,
  lTotalWidthMaxCm: 300,
  lTallWidthMinCm: 3,
  lTallWidthMarginCm: 2,
  lTallHeightMinCm: 10,
  lTallHeightMaxCm: 200,
  lLowHeightMinCm: 5,
  lLowHeightMarginCm: 1,
} as const;
