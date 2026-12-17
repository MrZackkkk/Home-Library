import type { LibraryState, Shelf } from '../types';

export const DEFAULT_PX_PER_CM = 16;
export const MIN_PX_PER_CM = 8;
export const MAX_PX_PER_CM = 28;

export const DEFAULT_SHELVES: Shelf[] = [
  {
    id: 'wall-shelf',
    name: 'Wall Shelf',
    subtitle: 'Rectangular',
    type: 'rect',
    width: 45.0,
    height: 25.0,
    depth: 20.0,
  },
  {
    id: 'niche-a',
    name: 'L-Shaped Niche A',
    subtitle: 'Tall Left',
    type: 'l-shape',
    tallSide: 'left',
    totalWidth: 34.4,
    tallWidth: 17.0,
    tallHeight: 27.4,
    lowHeight: 17.8,
    depth: 22.0,
  },
  {
    id: 'niche-b',
    name: 'L-Shaped Niche B',
    subtitle: 'Tall Right (Mirrored)',
    type: 'l-shape',
    tallSide: 'right',
    totalWidth: 34.4,
    tallWidth: 17.0,
    tallHeight: 27.4,
    lowHeight: 17.8,
    depth: 22.0,
  },
];

export const DEFAULT_LIBRARY_STATE: LibraryState = {
  version: 1,
  shelves: DEFAULT_SHELVES,
  books: [
    {
      id: 'book-arch-happiness',
      title: 'The Architecture of Happiness',
      color: '#C85A32',
      height: 23.2,
      width: 2.8,
      depth: 15.8,
    },
    {
      id: 'book-dune-hc',
      title: 'Dune',
      color: '#D49B35',
      height: 24.4,
      width: 4.6,
      depth: 16.5,
    },
    {
      id: 'book-everyday-things',
      title: 'The Design of Everyday Things',
      color: '#2D6A74',
      height: 21.0,
      width: 2.6,
      depth: 14.0,
    },
    {
      id: 'book-world-atlas',
      title: 'World Atlas (Large Folio)',
      color: '#3A4E8C',
      height: 26.2,
      width: 3.4,
      depth: 23.5,
    },
  ],
  placements: [
    {
      bookId: 'book-arch-happiness',
      shelfId: 'wall-shelf',
      x: 0,
      y: 0,
      orientation: 'vertical',
    },
    {
      bookId: 'book-dune-hc',
      shelfId: 'niche-a',
      x: 0,
      y: 0,
      orientation: 'vertical',
    },
    {
      bookId: 'book-everyday-things',
      shelfId: 'niche-a',
      x: 11.0,
      y: 0,
      orientation: 'horizontal',
    },
  ],
};

export const BOOK_COLOR_PRESETS = [
  '#C85A32', // Terracotta
  '#D49B35', // Ochre Gold
  '#2D6A74', // Slate Teal
  '#3A4E8C', // Deep Indigo
  '#6E3B4E', // Burgundy Linen
  '#4A6B4E', // Forest Cloth
  '#D9CFC1', // Warm Parchment
  '#2B2D34', // Charcoal Cloth
  '#B84A58', // Crimson
  '#5C5387', // Plum
  '#C27D52', // Saddle Tan
  '#4978A6', // Steel Blue
];

export function normalizeHex(input: string): string | null {
  const trimmed = input.trim();
  const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  if (/^#[0-9A-Fa-f]{6}$/.test(withHash)) {
    return withHash.toUpperCase();
  }
  if (/^#[0-9A-Fa-f]{3}$/.test(withHash)) {
    const r = withHash[1];
    const g = withHash[2];
    const b = withHash[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return null;
}

/**
 * Computes black or white spine text based on WCAG relative luminance for high contrast.
 */
export function getContrastTextColor(hex: string): '#121316' | '#F7F8FA' {
  const normalized = normalizeHex(hex) ?? '#3A4E8C';
  const r8 = parseInt(normalized.slice(1, 3), 16) / 255;
  const g8 = parseInt(normalized.slice(3, 5), 16) / 255;
  const b8 = parseInt(normalized.slice(5, 7), 16) / 255;

  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);

  const luminance =
    0.2126 * toLinear(r8) + 0.7152 * toLinear(g8) + 0.0722 * toLinear(b8);

  return luminance > 0.36 ? '#121316' : '#F7F8FA';
}

export function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}
