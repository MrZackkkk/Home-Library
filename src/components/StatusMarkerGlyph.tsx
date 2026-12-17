import React from 'react';

export type StatusMarkerKind = 'reading' | 'finished' | 'loaned';

interface StatusMarkerGlyphProps {
  kind: StatusMarkerKind;
  size?: number;
  className?: string;
}

/**
 * Shared, restrained reading-status glyph used both on book spines and
 * directly inside the toolbar filter pills so the filter bar acts as an
 * intuitive built-in legend.
 */
export const StatusMarkerGlyph: React.FC<StatusMarkerGlyphProps> = ({
  kind,
  size = 11,
  className = '',
}) => {
  if (kind === 'reading') {
    // Classic notched bookmark ribbon
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
        className={`status-glyph status-glyph--reading ${className}`.trim()}
      >
        <path
          d="M2.75 1.5h6.5a.75.75 0 0 1 .75.75v8.35a.35.35 0 0 1-.56.28L6 8.35l-3.44 2.53a.35.35 0 0 1-.56-.28V2.25a.75.75 0 0 1 .75-.75Z"
          fill="currentColor"
        />
      </svg>
    );
  }

  if (kind === 'finished') {
    // Crisp restrained checkmark
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
        className={`status-glyph status-glyph--finished ${className}`.trim()}
      >
        <circle
          cx="6"
          cy="6"
          r="4.75"
          fill="currentColor"
          fillOpacity="0.18"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        <path
          d="M3.9 6.15 5.35 7.6 8.2 4.55"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  // Loaned out: small directional arrow/corner dot marker
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      className={`status-glyph status-glyph--loaned ${className}`.trim()}
    >
      <circle
        cx="6"
        cy="6"
        r="4.5"
        fill="currentColor"
        fillOpacity="0.2"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <path
        d="M4.5 7.5 7.5 4.5M5 4.5h2.5V7"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};
