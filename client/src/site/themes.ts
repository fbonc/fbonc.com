import type { Color } from '../particles/core';
import type { Tone } from '../particles/director/composition';

export type Theme = {
  label: string;
  colors: {
    bg: string;
    edge: string;      // the background darkens toward the edges of the screen
    ink: string;
    muted: string;
    faint: string;     // rules, hover fills
    accent: string;
  };
  /** One face for all the type; mono only for code in writings. */
  fonts: { text: string; mono: string };
  particles: {
    tone: Tone;
    ink: Color;        // text and objects
    mass: Color;       // the stippled images: opaque, so overlapping dots read as one flat shape
    dust: Color;       // the background field
    accent: Color;
  };
};

const SERIF = "'Newsreader Variable', 'Iowan Old Style', Georgia, serif";
const SANS = "'Inter Variable', system-ui, sans-serif";
const MONO = "'IBM Plex Mono', ui-monospace, monospace";

export const THEMES = {
  paper: {
    label: 'Ink on paper',
    colors: { bg: '#e9e4dc', edge: '#cec6ba', ink: '#2b2a2b', muted: '#6b665f', faint: '#c4bcb0', accent: '#405459' },
    fonts: { text: SERIF, mono: MONO },
    particles: { tone: 'ink', ink: [0.17, 0.16, 0.17, 0.9], dust: [0.25, 0.33, 0.35, 0.2], accent: [0.25, 0.33, 0.35, 0.9], mass: [0.25, 0.33, 0.35, 1] },
  },
  night: {
    label: 'Light on dark',
    colors: { bg: '#14151a', edge: '#08090b', ink: '#e9e6df', muted: '#8d8a83', faint: '#2c2d33', accent: '#d8a657' },
    fonts: { text: SERIF, mono: MONO },
    particles: { tone: 'light', ink: [0.93, 0.91, 0.87, 0.88], dust: [0.93, 0.91, 0.87, 0.18], accent: [0.85, 0.65, 0.34, 0.9], mass: [0.86, 0.8, 0.7, 1] },
  },
  blueprint: {
    label: 'Blueprint',
    colors: { bg: '#15365f', edge: '#0b2240', ink: '#e8f0fa', muted: '#93acc9', faint: '#2a4c76', accent: '#f4c95d' },
    fonts: { text: SANS, mono: MONO },
    particles: { tone: 'light', ink: [0.91, 0.94, 0.98, 0.85], dust: [0.91, 0.94, 0.98, 0.16], accent: [0.96, 0.79, 0.36, 0.9], mass: [0.9, 0.93, 0.98, 1] },
  },
  sepia: {
    label: 'Sepia',
    colors: { bg: '#eadfc8', edge: '#d3c2a2', ink: '#3a2817', muted: '#7b6650', faint: '#cdbc9c', accent: '#8b3a12' },
    fonts: { text: SERIF, mono: MONO },
    particles: { tone: 'ink', ink: [0.23, 0.16, 0.09, 0.88], dust: [0.23, 0.16, 0.09, 0.2], accent: [0.55, 0.23, 0.07, 0.9], mass: [0.42, 0.17, 0.1, 1] },
  },
} satisfies Record<string, Theme>;

export type ThemeName = keyof typeof THEMES;
