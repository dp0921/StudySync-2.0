/**
 * StudySync — BrandMark.js
 * Shared geometric brand mark and theme toggle button.
 */
import React from 'react';
import { Sun, Moon } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

export function BrandMark({ size = 24 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect width="28" height="28" rx="7" fill="var(--ink-primary)" />
      <path
        d="M7 10.5L14 7L21 10.5L14 14L7 10.5Z"
        stroke="var(--bg-surface)"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M7 14.5L14 18L21 14.5"
        stroke="var(--blue-eraser)"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M7 18.5L14 22L21 18.5"
        stroke="var(--bg-surface)"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeOpacity="0.65"
      />
    </svg>
  );
}

export function ThemeToggle({ className = '' }) {
  const { isDark, toggleTheme } = useTheme();
  return (
    <button
      type="button"
      onClick={toggleTheme}
      className={`theme-toggle-btn ${className}`}
      title={isDark ? 'Switch to Light mode' : 'Switch to Dark mode'}
      aria-label={isDark ? 'Switch to Light mode' : 'Switch to Dark mode'}
    >
      {isDark ? <Sun size={15} /> : <Moon size={15} />}
    </button>
  );
}
