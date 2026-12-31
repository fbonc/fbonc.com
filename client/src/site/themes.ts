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
  newsprint: {
    label: 'Black halftone on newsprint',
    colors: { bg: '#f3f1ec', edge: '#dedad1', ink: '#0a0a0a', muted: '#6e6e6e', faint: '#d0ccc2', accent: '#0a0a0a' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.04, 0.04, 0.04, 0.92], accent: [0.04, 0.04, 0.04, 0.92], mass: [0.04, 0.04, 0.04, 1] },
  },
  void: {
    label: 'Pure black: a gallery after hours',
    colors: { bg: '#000000', edge: '#000000', ink: '#f7f7f7', muted: '#747474', faint: '#222222', accent: '#f7f7f7' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'light', ink: [0.97, 0.97, 0.97, 0.9], accent: [0.97, 0.97, 0.97, 0.95], mass: [0.97, 0.97, 0.97, 1] },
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
  olive: {
    label: 'Olive leaf on limestone',
    colors: { bg: '#ebe8dc', edge: '#d4cfbc', ink: '#505a2a', muted: '#636d3d', faint: '#d0cbb7', accent: '#505a2a' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.32, 0.35, 0.16, 0.9], accent: [0.32, 0.35, 0.16, 0.92], mass: [0.36, 0.4, 0.21, 1] },
  },
  nocturne: {
    label: 'Lime-white on the sea at night',
    colors: { bg: '#101b2c', edge: '#08101c', ink: '#f2ebd9', muted: '#898271', faint: '#22304a', accent: '#f2ebd9' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'light', ink: [0.95, 0.92, 0.85, 0.9], accent: [0.95, 0.92, 0.85, 0.92], mass: [0.95, 0.92, 0.85, 1] },
  },
  cyanotype: {
    label: 'White on cyanotype blue, as a sun print',
    colors: { bg: '#1d4677', edge: '#13335a', ink: '#ffffff', muted: '#b2b2b2', faint: '#2f5a8c', accent: '#ffffff' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'light', ink: [1, 1, 1, 0.9], accent: [1, 1, 1, 0.92], mass: [1, 1, 1, 1] },
  },
  albumen: {
    label: 'Sepia on cream, as an albumen print',
    colors: { bg: '#ece2cf', edge: '#d8c8a9', ink: '#6e4a29', muted: '#835e3d', faint: '#d6c6a6', accent: '#6e4a29' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.43, 0.29, 0.16, 0.9], accent: [0.43, 0.29, 0.16, 0.92], mass: [0.43, 0.29, 0.16, 1] },
  },
  chalkboard: {
    label: 'Chalk on slate',
    colors: { bg: '#27332f', edge: '#1b2421', ink: '#f2ede3', muted: '#9b978d', faint: '#3a4743', accent: '#f2ede3' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'light', ink: [0.95, 0.93, 0.89, 0.9], accent: [0.95, 0.93, 0.89, 0.92], mass: [0.95, 0.93, 0.89, 1] },
  },
  heather: {
    label: 'Muted violet on lilac grey',
    colors: { bg: '#d8cfd3', edge: '#bfb3b9', ink: '#4e4169', muted: '#61547d', faint: '#c6bbc1', accent: '#4e4169' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.31, 0.26, 0.41, 0.9], accent: [0.31, 0.26, 0.41, 0.92], mass: [0.35, 0.3, 0.46, 1] },
  },
  fog: {
    label: 'Slate indigo on blue-grey',
    colors: { bg: '#d0d4d9', edge: '#b5bbc3', ink: '#394871', muted: '#4b5b85', faint: '#bec4cb', accent: '#394871' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.23, 0.28, 0.44, 0.9], accent: [0.23, 0.28, 0.44, 0.92], mass: [0.25, 0.31, 0.47, 1] },
  },
  lichen: {
    label: 'Sage teal on grey-green',
    colors: { bg: '#d4d6ca', edge: '#b9bcae', ink: '#345046', muted: '#466358', faint: '#c2c5b7', accent: '#345046' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.2, 0.31, 0.27, 0.9], accent: [0.2, 0.31, 0.27, 0.92], mass: [0.27, 0.38, 0.34, 1] },
  },
  clay: {
    label: 'Madder on rose-grey clay',
    colors: { bg: '#dccdc5', edge: '#c4b1a7', ink: '#713536', muted: '#864747', faint: '#cbbab1', accent: '#713536' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.45, 0.21, 0.21, 0.9], accent: [0.45, 0.21, 0.21, 0.92], mass: [0.55, 0.3, 0.3, 1] },
  },
  harbour: {
    label: 'Deep teal on sea-mist grey',
    colors: { bg: '#cdd5d3', edge: '#b1bcba', ink: '#1e505a', muted: '#32636d', faint: '#bcc6c4', accent: '#1e505a' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.12, 0.31, 0.35, 0.9], accent: [0.12, 0.31, 0.35, 0.92], mass: [0.18, 0.37, 0.41, 1] },
  },
} satisfies Record<string, Theme>;

export type ThemeName = keyof typeof THEMES;

export function applyTheme(theme: Theme): void {
  const style = document.documentElement.style;
  for (const [key, value] of Object.entries(theme.colors)) style.setProperty(`--${key}`, value);
  style.setProperty('--font-text', theme.fonts.text);
  style.setProperty('--font-mono', theme.fonts.mono);
}
