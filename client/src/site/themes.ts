import type { Color } from '../particles/core';
import type { Tone } from '../particles/director/composition';

export type Theme = {
  label: string;
  colors: {
    bg: string;
    edge: string;      // the background darkens toward the edges of the screen
    ink: string;
    muted: string;
    faint: string;
    accent: string;
  };
  fonts: { text: string; mono: string };
  particles: {
    tone: Tone;
    ink: Color;
    mass: Color;       // the stippled images: opaque, so overlapping dots read as one flat shape
    accent: Color;
  };
};

const TEXT = "'Manrope Variable', system-ui, sans-serif";
const MONO = "'IBM Plex Mono', ui-monospace, monospace";

export const THEMES = {
  paper: {
    label: 'Ink on paper',
    colors: { bg: '#e9e4dc', edge: '#cec6ba', ink: '#405459', muted: '#556a6f', faint: '#c4bcb0', accent: '#405459' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.25, 0.33, 0.35, 0.9], accent: [0.25, 0.33, 0.35, 0.9], mass: [0.25, 0.33, 0.35, 1] },
  },
  prussian: {
    label: 'Prussian blue on washi, as the wave was printed',
    colors: { bg: '#ece6d8', edge: '#d6ccb6', ink: '#1f4069', muted: '#476a96', faint: '#cfc6b2', accent: '#1f4069' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.12, 0.25, 0.41, 0.9], accent: [0.12, 0.25, 0.41, 0.92], mass: [0.12, 0.25, 0.41, 1] },
  },
  graphite: {
    label: 'Graphite on cool paper',
    colors: { bg: '#e4e4e1', edge: '#cbcbc6', ink: '#404040', muted: '#666666', faint: '#cdcdc8', accent: '#404040' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.25, 0.25, 0.25, 0.9], accent: [0.25, 0.25, 0.25, 0.92], mass: [0.25, 0.25, 0.25, 1] },
  },
} satisfies Record<string, Theme>;

export type ThemeName = keyof typeof THEMES;

export function applyTheme(theme: Theme): void {
  const style = document.documentElement.style;
  for (const [key, value] of Object.entries(theme.colors)) style.setProperty(`--${key}`, value);
  style.setProperty('--font-text', theme.fonts.text);
  style.setProperty('--font-mono', theme.fonts.mono);
}
