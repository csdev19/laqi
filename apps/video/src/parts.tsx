import type { CSSProperties, ReactNode } from 'react'
import { AbsoluteFill, interpolate } from 'remotion'
import { C, MONO, SERIF, alpha, prog } from './theme'

/** The product's bolt, in currentColor. Same path as BoltMark.astro. */
export function Bolt({ size = 40 }: { size?: number }) {
  return (
    <svg width={Math.round(size * 0.68)} height={size} viewBox="0 0 210 309" fill="currentColor">
      <path d="M149 0L0 171H63L49.5 309L210 127H135L149 0Z" />
    </svg>
  )
}

/** The logo mark: icon.svg's two paths (plum shadow behind the violet bolt). */
export function LogoMark({ size = 160 }: { size?: number }) {
  return (
    <svg width={(size * 249) / 336} height={size} viewBox="0 0 249 336" fill="none">
      <path d="M188 27L39 198H102L88.5 336L249 154H174L188 27Z" fill="#590E45" />
      <path d="M149 0L0 171H63L49.5 309L210 127H135L149 0Z" fill={C.vio} />
    </svg>
  )
}

export type IconKind = 'frontend' | 'backend' | 'laqi'

/** DiagramIcon.astro's marks on a tinted tile. */
export function Tile({ kind, tint, size = 72 }: { kind: IconKind; tint: string; size?: number }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6 } as const
  return (
    <span
      style={{
        width: size,
        height: size,
        borderRadius: 18,
        flex: 'none',
        display: 'grid',
        placeItems: 'center',
        color: tint,
        background: alpha(tint, 0.12),
        border: `2px solid ${alpha(tint, 0.35)}`,
      }}
    >
      {kind === 'frontend' && (
        <svg width={size * 0.55} height={size * 0.55} viewBox="0 0 24 24" {...common}>
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <path d="M3 9h18" />
          <path d="M7 13h7M7 16h4" strokeLinecap="round" />
        </svg>
      )}
      {kind === 'backend' && (
        <svg width={size * 0.55} height={size * 0.55} viewBox="0 0 24 24" {...common}>
          <rect x="3" y="3.5" width="18" height="5.5" rx="1.8" />
          <rect x="3" y="11" width="18" height="5.5" rx="1.8" />
          <path d="M6.5 6.25h.01M6.5 13.75h.01" strokeLinecap="round" strokeWidth={2.2} />
          <path d="M7 19.5h10" strokeLinecap="round" />
        </svg>
      )}
      {kind === 'laqi' && <Bolt size={size * 0.5} />}
    </span>
  )
}

export function Background() {
  return (
    <AbsoluteFill style={{ background: C.bg }}>
      <AbsoluteFill
        style={{
          backgroundImage: `radial-gradient(${alpha(C.fg, 0.06)} 2px, transparent 2px)`,
          backgroundSize: '48px 48px',
        }}
      />
      <AbsoluteFill
        style={{
          background: `radial-gradient(900px 600px at 50% 0%, ${alpha(C.vio, 0.16)}, transparent 70%)`,
        }}
      />
    </AbsoluteFill>
  )
}

type CardProps = {
  kind: IconKind
  label: string
  title: string
  meta?: string
  tone: 'mint' | 'violet' | 'grey'
  metaColor?: string
  style?: CSSProperties
  titleColor?: string
}

/** A party box: tile, small label, title, one meta line. */
export function PartyCard({
  kind,
  label,
  title,
  meta,
  tone,
  metaColor,
  style,
  titleColor,
}: CardProps) {
  const violet = tone === 'violet'
  const grey = tone === 'grey'
  const tint = violet ? C.viol : grey ? C.dim2 : C.palem
  return (
    <div
      style={{
        position: 'absolute',
        width: 460,
        height: 168,
        boxSizing: 'border-box',
        padding: '0 24px',
        display: 'flex',
        alignItems: 'center',
        gap: 20,
        borderRadius: 24,
        background: violet ? alpha(C.vio, 0.1) : C.card,
        border: violet
          ? `3px dashed ${C.viol}`
          : grey
            ? `3px dashed ${C.dim2}`
            : `3px solid ${alpha(C.mint, 0.4)}`,
        boxShadow: violet ? `0 0 60px ${alpha(C.vio, 0.35)}` : undefined,
        fontFamily: MONO,
        ...style,
      }}
    >
      <Tile kind={kind} tint={tint} />
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            fontSize: 22,
            letterSpacing: 3,
            textTransform: 'uppercase',
            color: violet ? C.viotx : grey ? C.faint : C.mint,
          }}
        >
          {label}
        </div>
        <div style={{ fontSize: 26, fontWeight: 700, color: titleColor ?? C.fg, marginTop: 6 }}>
          {title}
        </div>
        {meta && (
          <div style={{ fontSize: 22, color: metaColor ?? C.dim, marginTop: 6 }}>{meta}</div>
        )}
      </div>
    </div>
  )
}

/** Serif italic caption pinned to the bottom, fading in between `from` and `to`. */
export function Caption({
  text,
  frame,
  from,
  to,
}: {
  text: string
  frame: number
  from: number
  to?: number
}) {
  const inn = prog(frame, from, from + 14)
  const out = to === undefined ? 0 : prog(frame, to, to + 12)
  const opacity = inn * (1 - out)
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 96,
        textAlign: 'center',
        fontFamily: SERIF,
        fontStyle: 'italic',
        fontSize: 58,
        color: C.fg,
        opacity,
        transform: `translateY(${(1 - inn) * 16}px)`,
      }}
    >
      {text}
    </div>
  )
}

/** Cross-fades a scene in and out over `edge` frames. */
export function Fade({
  frame,
  duration,
  edge = 15,
  fadeIn = true,
  fadeOut = true,
  children,
}: {
  frame: number
  duration: number
  edge?: number
  fadeIn?: boolean
  fadeOut?: boolean
  children: ReactNode
}) {
  const a = fadeIn ? interpolate(frame, [0, edge], [0, 1], { extrapolateRight: 'clamp' }) : 1
  const b = fadeOut
    ? interpolate(frame, [duration - edge, duration], [1, 0], { extrapolateLeft: 'clamp' })
    : 1
  return <AbsoluteFill style={{ opacity: Math.min(a, b) }}>{children}</AbsoluteFill>
}

/** A window with a title bar and three dots, shared by the terminal and the browser. */
export function Window({
  title,
  style,
  children,
  center,
}: {
  title: ReactNode
  style: CSSProperties
  children: ReactNode
  center?: boolean
}) {
  return (
    <div
      style={{
        position: 'absolute',
        borderRadius: 20,
        background: C.win,
        border: `2px solid ${C.line2}`,
        boxShadow: `0 30px 90px ${alpha(C.bg, 0.8)}`,
        overflow: 'hidden',
        fontFamily: MONO,
        ...style,
      }}
    >
      <div
        style={{
          height: 64,
          background: C.winbar,
          borderBottom: `2px solid ${C.line}`,
          display: 'flex',
          alignItems: 'center',
          padding: '0 24px',
          gap: 12,
        }}
      >
        {[0, 1, 2].map((i) => (
          <span key={i} style={{ width: 16, height: 16, borderRadius: 8, background: C.line2 }} />
        ))}
        <div
          style={{
            flex: 1,
            textAlign: center ? 'center' : 'left',
            marginLeft: center ? -60 : 16,
            color: C.dim,
            fontSize: 22,
          }}
        >
          {title}
        </div>
      </div>
      {children}
    </div>
  )
}

/** Characters of `text` revealed `cps` per frame after `start`. */
export const typed = (text: string, frame: number, start: number, cps = 1.2) =>
  text.slice(0, Math.max(0, Math.floor((frame - start) * cps)))
