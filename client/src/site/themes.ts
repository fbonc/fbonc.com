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
    colors: { bg: '#e9e4dc', edge: '#cec6ba', ink: '#2b2a2b', muted: '#6b665f', faint: '#c4bcb0', accent: '#405459' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.17, 0.16, 0.17, 0.9], accent: [0.25, 0.33, 0.35, 0.9], mass: [0.25, 0.33, 0.35, 1] },
  },
  newsprint: {
    label: 'Black halftone on newsprint',
    colors: { bg: '#f3f1ec', edge: '#dedad1', ink: '#111111', muted: '#5e5e5e', faint: '#d0ccc2', accent: '#111111' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.07, 0.07, 0.07, 0.92], accent: [0.07, 0.07, 0.07, 0.92], mass: [0.04, 0.04, 0.04, 1] },
  },
  void: {
    label: 'Pure black: a gallery after hours',
    colors: { bg: '#000000', edge: '#000000', ink: '#d6d6d6', muted: '#7d7d7d', faint: '#222222', accent: '#ffffff' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'light', ink: [0.9, 0.9, 0.9, 0.9], accent: [1, 1, 1, 0.95], mass: [0.97, 0.97, 0.97, 1] },
  },
  prussian: {
    label: 'Prussian blue on washi, as the wave was printed',
    colors: { bg: '#ece6d8', edge: '#d6ccb6', ink: '#1b2a3d', muted: '#5d6675', faint: '#cfc6b2', accent: '#1f3f66' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.11, 0.17, 0.24, 0.9], accent: [0.12, 0.25, 0.4, 0.92], mass: [0.12, 0.25, 0.41, 1] },
  },
  sanguine: {
    label: 'Red chalk on cream, as an old drawing',
    colors: { bg: '#efe7da', edge: '#dccdb6', ink: '#33231c', muted: '#7a6457', faint: '#d9cab4', accent: '#8c3b26' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.2, 0.14, 0.11, 0.9], accent: [0.55, 0.23, 0.15, 0.92], mass: [0.55, 0.24, 0.16, 1] },
  },
  graphite: {
    label: 'Graphite on cool paper',
    colors: { bg: '#e4e4e1', edge: '#cbcbc6', ink: '#262626', muted: '#6b6b69', faint: '#cdcdc8', accent: '#3a3a3a' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.15, 0.15, 0.15, 0.9], accent: [0.23, 0.23, 0.23, 0.92], mass: [0.25, 0.25, 0.25, 1] },
  },
  aegean: {
    label: 'Cobalt on whitewash, as an island wall',
    colors: { bg: '#f3f1ec', edge: '#dedbd2', ink: '#1c2b45', muted: '#5f6878', faint: '#d5d1c6', accent: '#2453a0' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.14, 0.33, 0.63, 0.9], accent: [0.14, 0.33, 0.63, 0.92], mass: [0.14, 0.33, 0.63, 1] },
  },
  terracotta: {
    label: 'Fired clay on sun-bleached plaster',
    colors: { bg: '#efe4d3', edge: '#dccab0', ink: '#3a271d', muted: '#7d6252', faint: '#dac8ae', accent: '#b0532f' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.69, 0.33, 0.18, 0.9], accent: [0.69, 0.33, 0.18, 0.92], mass: [0.69, 0.33, 0.18, 1] },
  },
  olive: {
    label: 'Olive leaf on limestone',
    colors: { bg: '#ebe8dc', edge: '#d4cfbc', ink: '#2c2f24', muted: '#6a6c5a', faint: '#d0cbb7', accent: '#5b6535' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.36, 0.4, 0.21, 0.9], accent: [0.36, 0.4, 0.21, 0.92], mass: [0.36, 0.4, 0.21, 1] },
  },
  nocturne: {
    label: 'Lime-white on the sea at night',
    colors: { bg: '#101b2c', edge: '#08101c', ink: '#e4dfd2', muted: '#8b93a0', faint: '#22304a', accent: '#f1ead8' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'light', ink: [0.89, 0.87, 0.82, 0.9], accent: [0.95, 0.92, 0.85, 0.92], mass: [0.95, 0.92, 0.85, 1] },
  },
  cyanotype: {
    label: 'White on cyanotype blue, as a sun print',
    colors: { bg: '#1d4677', edge: '#13335a', ink: '#eef2f5', muted: '#a9bcd2', faint: '#2f5a8c', accent: '#ffffff' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'light', ink: [1, 1, 1, 0.9], accent: [1, 1, 1, 0.92], mass: [1, 1, 1, 1] },
  },
  albumen: {
    label: 'Sepia on cream, as an albumen print',
    colors: { bg: '#ece2cf', edge: '#d8c8a9', ink: '#3a2a1c', muted: '#7a6650', faint: '#d6c6a6', accent: '#6e4a2a' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.43, 0.29, 0.16, 0.9], accent: [0.43, 0.29, 0.16, 0.92], mass: [0.43, 0.29, 0.16, 1] },
  },
  riso: {
    label: 'Fluorescent pink on newsprint, as a risograph',
    colors: { bg: '#f4f1ea', edge: '#e2ddd1', ink: '#2a2528', muted: '#6e686a', faint: '#dcd6cb', accent: '#e83f8c' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.91, 0.25, 0.55, 0.9], accent: [0.91, 0.25, 0.55, 0.92], mass: [0.91, 0.25, 0.55, 1] },
  },
  darkroom: {
    label: 'Safelight red in the dark',
    colors: { bg: '#0f0707', edge: '#060303', ink: '#e8d6d0', muted: '#8f6f69', faint: '#2a1614', accent: '#e2553a' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'light', ink: [0.89, 0.33, 0.23, 0.9], accent: [0.89, 0.33, 0.23, 0.92], mass: [0.89, 0.33, 0.23, 1] },
  },
  phosphor: {
    label: 'Green phosphor on a dark screen',
    colors: { bg: '#0a110c', edge: '#050906', ink: '#cfe8d5', muted: '#6f8f78', faint: '#1a2a1f', accent: '#79d796' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'light', ink: [0.47, 0.84, 0.59, 0.9], accent: [0.47, 0.84, 0.59, 0.92], mass: [0.47, 0.84, 0.59, 1] },
  },
  gilt: {
    label: 'Gold leaf on lacquer',
    colors: { bg: '#16120d', edge: '#0b0906', ink: '#e6dccb', muted: '#8c8170', faint: '#2b2419', accent: '#c9a45c' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'light', ink: [0.79, 0.64, 0.36, 0.9], accent: [0.79, 0.64, 0.36, 0.92], mass: [0.79, 0.64, 0.36, 1] },
  },
  chalkboard: {
    label: 'Chalk on slate',
    colors: { bg: '#27332f', edge: '#1b2421', ink: '#e8e5da', muted: '#9aa39e', faint: '#3a4743', accent: '#f1eee4' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'light', ink: [0.95, 0.93, 0.89, 0.9], accent: [0.95, 0.93, 0.89, 0.92], mass: [0.95, 0.93, 0.89, 1] },
  },
  heather: {
    label: 'Muted violet on lilac grey',
    colors: { bg: '#d8cfd3', edge: '#bfb3b9', ink: '#221e26', muted: '#6b6270', faint: '#c6bbc1', accent: '#5a4c76' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.35, 0.3, 0.46, 0.9], accent: [0.35, 0.3, 0.46, 0.92], mass: [0.35, 0.3, 0.46, 1] },
  },
  fog: {
    label: 'Slate indigo on blue-grey',
    colors: { bg: '#d0d4d9', edge: '#b5bbc3', ink: '#1d2229', muted: '#626a74', faint: '#bec4cb', accent: '#3f5078' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.25, 0.31, 0.47, 0.9], accent: [0.25, 0.31, 0.47, 0.92], mass: [0.25, 0.31, 0.47, 1] },
  },
  lichen: {
    label: 'Sage teal on grey-green',
    colors: { bg: '#d4d6ca', edge: '#b9bcae', ink: '#21251f', muted: '#646a5e', faint: '#c2c5b7', accent: '#466257' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.27, 0.38, 0.34, 0.9], accent: [0.27, 0.38, 0.34, 0.92], mass: [0.27, 0.38, 0.34, 1] },
  },
  clay: {
    label: 'Madder on rose-grey clay',
    colors: { bg: '#dccdc5', edge: '#c4b1a7', ink: '#291f1c', muted: '#6e5e58', faint: '#cbbab1', accent: '#8b4c4c' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.55, 0.3, 0.3, 0.9], accent: [0.55, 0.3, 0.3, 0.92], mass: [0.55, 0.3, 0.3, 1] },
  },
  harbour: {
    label: 'Deep teal on sea-mist grey',
    colors: { bg: '#cdd5d3', edge: '#b1bcba', ink: '#1c2423', muted: '#5f6b69', faint: '#bcc6c4', accent: '#2f5f68' },
    fonts: { text: TEXT, mono: MONO },
    particles: { tone: 'ink', ink: [0.18, 0.37, 0.41, 0.9], accent: [0.18, 0.37, 0.41, 0.92], mass: [0.18, 0.37, 0.41, 1] },
  },
} satisfies Record<string, Theme>;

export type ThemeName = keyof typeof THEMES;

export function applyTheme(theme: Theme): void {
  const style = document.documentElement.style;
  for (const [key, value] of Object.entries(theme.colors)) style.setProperty(`--${key}`, value);
  style.setProperty('--font-text', theme.fonts.text);
  style.setProperty('--font-mono', theme.fonts.mono);
}
