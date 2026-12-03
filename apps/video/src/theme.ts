import { interpolate, spring } from 'remotion'

// Mirrors of packages/tokens/src/tokens.css, the only file allowed to hold
// these hexes. theme.test.ts fails if one drifts. Keys are the token names.
export const C = {
  bg: '#0b0a0f',
  panel: '#121019',
  panel2: '#171522',
  line: '#241f35',
  line2: '#332a4a',
  fg: '#eae7f2',
  dim: '#a49fba',
  faint: '#6e6889',
  dim2: '#5c5678',
  vio: '#7a00ff',
  viol: '#a366ff',
  viotx: '#b07bff',
  mag: '#ff00a0',
  magl: '#ff7ac8',
  magtx: '#ff5cbd',
  mint: '#00ffc2',
  red: '#ff0058',
  warn: '#ffb020',
  palev: '#c9a6ff',
  palem: '#7fefd8',
  card: '#151320',
  win: '#0d0b13',
  winbar: '#100e17',
  'ts-badge': '#3178c6',
} as const

export const MONO = '"JetBrains Mono", ui-monospace, monospace'
export const SERIF = '"Source Serif 4", Georgia, serif'

/** `#rrggbb` plus an alpha, for tints and glows without declaring new hexes. */
export const alpha = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}

export const FPS = 30
export const sec = (s: number) => Math.round(s * FPS)

type S = { frame: number; fps?: number; delay?: number }

/** A soft entrance, 0 to 1, no overshoot. */
export const ease = ({ frame, fps = FPS, delay = 0 }: S) =>
  spring({ frame: frame - delay, fps, config: { damping: 200 } })

/** Linear progress from `from` to `to` frames, clamped to 0..1. */
export const prog = (frame: number, from: number, to: number) =>
  interpolate(frame, [from, to], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
