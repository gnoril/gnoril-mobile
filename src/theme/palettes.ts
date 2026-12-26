export type ThemeMode = 'light' | 'dark' | 'sepia';

export interface Palette {
  mode: ThemeMode;
  isDark: boolean;
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  accentText: string;
  accentSoft: string;
  danger: string;
  success: string;
  readerBg: string;
  readerText: string;
}

export const PALETTES: Record<ThemeMode, Palette> = {
  light: {
    mode: 'light',
    isDark: false,
    bg: '#fafafa',
    surface: '#ffffff',
    surfaceAlt: '#f4f4f5',
    border: '#e4e4e7',
    text: '#18181b',
    textMuted: '#71717a',
    accent: '#18181b',
    accentText: '#ffffff',
    accentSoft: 'rgba(24, 24, 27, 0.08)',
    danger: '#dc2626',
    success: '#059669',
    readerBg: '#ffffff',
    readerText: '#1c1917',
  },
  dark: {
    mode: 'dark',
    isDark: true,
    bg: '#161618',
    surface: '#1e1e21',
    surfaceAlt: '#26262a',
    border: '#2e2e33',
    text: '#f4f4f5',
    textMuted: '#a1a1aa',
    accent: '#f4f4f5',
    accentText: '#161618',
    accentSoft: 'rgba(244, 244, 245, 0.10)',
    danger: '#ef4444',
    success: '#10b981',
    readerBg: '#161618',
    readerText: '#e4e4e7',
  },
  sepia: {
    mode: 'sepia',
    isDark: false,
    bg: '#f5efe6',
    surface: '#fbf7f0',
    surfaceAlt: '#ede4d5',
    border: '#ddd1be',
    text: '#2d2419',
    textMuted: '#786752',
    accent: '#4a3728',
    accentText: '#fbf7f0',
    accentSoft: 'rgba(74, 55, 40, 0.10)',
    danger: '#b91c1c',
    success: '#047857',
    readerBg: '#f6efe3',
    readerText: '#2c2217',
  },
};

export const HIGHLIGHT_COLORS = [
  { id: 'gold', label: 'Gold', value: 'rgba(255, 220, 120, 0.55)', border: '#d9a425' },
  { id: 'sage', label: 'Sage', value: 'rgba(167, 222, 178, 0.55)', border: '#4da365' },
  { id: 'blue', label: 'Blue', value: 'rgba(169, 198, 242, 0.55)', border: '#4e7cc7' },
  { id: 'rose', label: 'Rose', value: 'rgba(229, 178, 206, 0.55)', border: '#b85c91' },
  { id: 'gray', label: 'Gray', value: 'rgba(190, 190, 196, 0.45)', border: '#8a8a94' },
];
