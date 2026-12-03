import { interpolate } from 'remotion'
import { Caption, Fade, PartyCard } from '../parts'
import { C, MONO, alpha, ease, prog } from '../theme'

export const DIAGRAM_FRAMES = 465

const CODE = [
  {
    indent: 0,
    parts: [
      ['export', C.viol],
      [' interface ', C.viol],
      ['Todo', C.palem],
      [' {', C.dim],
    ],
  },
  {
    indent: 1,
    parts: [
      ['id', C.fg],
      [': ', C.dim],
      ['string', C.warn],
      [';', C.dim],
    ],
  },
  {
    indent: 1,
    parts: [
      ['title', C.fg],
      [': ', C.dim],
      ['string', C.warn],
      [';', C.dim],
    ],
  },
  {
    indent: 1,
    parts: [
      ['done', C.fg],
      [': ', C.dim],
      ['boolean', C.warn],
      [';', C.dim],
    ],
  },
  { indent: 0, parts: [['}', C.dim]] },
] as const

const LINE_START = [150, 170, 190, 210, 230]
const CPS = 1.4

// Layout at 1920x1080, mirrored from the site's after-diagram.
const CARD_W = 460
const FRONT_X = 100
const LAQI_X = 730
const BACK_X = 1360
const ROW_Y = 590

function Wire({
  d,
  color,
  p,
  dashed,
  arrow,
}: {
  d: string
  color: string
  p: number
  dashed?: boolean
  arrow?: boolean
}) {
  return (
    <path
      d={d}
      fill="none"
      stroke={color}
      strokeWidth={4}
      strokeLinecap="round"
      strokeLinejoin="round"
      pathLength={1}
      strokeDasharray={dashed ? '0.012 0.012' : 1}
      strokeDashoffset={dashed ? 0 : 1 - p}
      opacity={dashed ? p : 1}
      markerEnd={arrow && p > 0.99 ? `url(#arrow-${color.slice(1)})` : undefined}
    />
  )
}

function Label({
  x,
  y,
  w,
  text,
  color,
  frame,
  from,
  align = 'left',
}: {
  x: number
  y: number
  w?: number
  text: string
  color: string
  frame: number
  from: number
  align?: 'left' | 'center'
}) {
  return (
    <div
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: w,
        textAlign: align,
        fontFamily: MONO,
        fontSize: 24,
        lineHeight: 1.35,
        color,
        opacity: prog(frame, from, from + 14),
        whiteSpace: 'pre-line',
      }}
    >
      {text}
    </div>
  )
}

export function DiagramScene({ frame }: { frame: number }) {
  // Beat A -> B: the two parties drop from the middle to the bottom row.
  const drop = ease({ frame, delay: 118 })
  const rowY = interpolate(drop, [0, 1], [370, ROW_Y])
  const blocked = 1 - prog(frame, 112, 130)
  const dots = '.'.repeat(1 + (Math.floor(frame / 12) % 3))

  const backendReal = frame >= 300
  const frontNow = frame >= 385
  const laqi = ease({ frame, delay: 292 })

  const contractIn = ease({ frame, delay: 126 })
  const contractH = 330
  const contractTop = 110
  const contractMid = contractTop + contractH / 2

  const frontCx = FRONT_X + CARD_W / 2
  const backCx = BACK_X + CARD_W / 2
  const laqiCx = LAQI_X + CARD_W / 2

  return (
    <Fade frame={frame} duration={DIAGRAM_FRAMES} fadeIn={false}>
      {/* wires */}
      <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
        <defs>
          {[C.viol, C.mint].map((c) => (
            <marker
              key={c}
              id={`arrow-${c.slice(1)}`}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto"
            >
              <path d="M0 0L10 5L0 10z" fill={c} />
            </marker>
          ))}
        </defs>
        {/* blocked line (beat A) */}
        <g opacity={blocked}>
          <path
            d={`M${FRONT_X + CARD_W} ${rowY + 84}H${960 - 50}`}
            stroke={C.dim2}
            strokeWidth={4}
            strokeDasharray="12 12"
            fill="none"
          />
          <path
            d={`M${BACK_X} ${rowY + 84}H${960 + 50}`}
            stroke={C.dim2}
            strokeWidth={4}
            strokeDasharray="12 12"
            fill="none"
          />
        </g>
        {/* contract -> parties, green: real and permanent */}
        <Wire
          d={`M${960 - 300} ${contractMid}H${frontCx}V${ROW_Y}`}
          color={C.mint}
          p={prog(frame, 262, 292)}
        />
        <Wire
          d={`M${960 + 300} ${contractMid}H${backCx}V${ROW_Y}`}
          color={C.mint}
          p={prog(frame, 262, 292)}
        />
        {/* contract -> laqi, violet */}
        <Wire
          d={`M${laqiCx} ${ROW_Y}V${contractTop + contractH}`}
          color={C.viol}
          p={prog(frame, 318, 346)}
        />
        {/* laqi -> frontend, violet, serves now */}
        <Wire
          d={`M${LAQI_X} ${ROW_Y + 84}H${FRONT_X + CARD_W + 4}`}
          color={C.viol}
          p={prog(frame, 362, 384)}
          arrow
        />
      </svg>

      {/* beat A: blocked marker */}
      <div
        style={{
          position: 'absolute',
          left: 960 - 50,
          top: rowY + 84 - 50,
          width: 100,
          height: 100,
          opacity: blocked,
          display: 'grid',
          placeItems: 'center',
          fontFamily: MONO,
          fontSize: 90,
          color: C.mag,
        }}
      >
        ×
      </div>
      <div
        style={{
          position: 'absolute',
          left: 960 - 200,
          top: rowY + 84 + 64,
          width: 400,
          textAlign: 'center',
          opacity: blocked,
          fontFamily: MONO,
          fontSize: 24,
          color: C.mag,
          letterSpacing: 2,
        }}
      >
        waiting for the API
      </div>

      {/* parties */}
      <PartyCard
        kind="frontend"
        label="frontend"
        title={frontNow ? 'Builds today' : 'Ready to build'}
        meta={frontNow ? '2–3 sprints ahead' : `waiting for the API${dots}`}
        metaColor={frontNow ? C.mint : C.dim}
        tone="mint"
        style={{ left: FRONT_X, top: rowY, opacity: ease({ frame, delay: 6 }) }}
      />
      <PartyCard
        kind="backend"
        label="backend"
        title={backendReal ? 'Builds it for real' : 'Still building'}
        meta={backendReal ? 'in parallel' : 'sprint 3 of 5'}
        metaColor={backendReal ? C.mint : C.mag}
        tone="mint"
        style={{ left: BACK_X, top: rowY, opacity: ease({ frame, delay: 16 }) }}
      />
      <PartyCard
        kind="laqi"
        label="laqi"
        title="Serves the contract"
        meta="temporary · every state"
        tone="violet"
        style={{
          left: LAQI_X,
          top: ROW_Y,
          opacity: laqi,
          transform: `scale(${0.92 + 0.08 * laqi})`,
        }}
      />

      {/* contract card */}
      <Label
        x={660}
        y={contractTop - 54}
        w={600}
        text="frontend + backend agree on it together"
        color={C.palem}
        frame={frame}
        from={134}
        align="center"
      />
      <div
        style={{
          position: 'absolute',
          left: 660,
          top: contractTop,
          width: 600,
          height: contractH,
          boxSizing: 'border-box',
          borderRadius: 22,
          background: C.card,
          border: `3px solid ${alpha(C.mint, 0.4)}`,
          fontFamily: MONO,
          opacity: contractIn,
          transform: `translateY(${(1 - contractIn) * 24}px)`,
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            height: 64,
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            padding: '0 22px',
            borderBottom: `2px solid ${C.line}`,
            fontSize: 22,
            color: C.dim,
          }}
        >
          <span
            style={{
              background: '#3178c6',
              color: C.fg,
              fontWeight: 700,
              padding: '2px 10px',
              borderRadius: 6,
            }}
          >
            TS
          </span>
          <span style={{ flex: 1 }}>api contract</span>
          <span style={{ color: C.palem }}>todo.ts</span>
        </div>
        <div style={{ padding: '22px 28px', fontSize: 30, lineHeight: 1.5, whiteSpace: 'pre' }}>
          {CODE.map((line, i) => {
            const n = Math.max(0, Math.floor((frame - LINE_START[i]) * CPS))
            const text = line.parts.map((p) => p[0]).join('')
            let left = n
            return (
              <div key={i} style={{ paddingLeft: line.indent * 36, minHeight: 45 }}>
                {line.parts.map(([t, color], j) => {
                  const shown = t.slice(0, left)
                  left = Math.max(0, left - t.length)
                  return (
                    <span key={j} style={{ color }}>
                      {shown}
                    </span>
                  )
                })}
                {n > 0 && n < text.length && <span style={{ color: C.fg }}>▌</span>}
              </div>
            )
          })}
        </div>
      </div>

      {/* wire labels */}
      <Label
        x={laqiCx + 24}
        y={contractTop + contractH + 36}
        text={'laqi reads the contract\nand simulates every endpoint'}
        color={C.viotx}
        frame={frame}
        from={332}
      />
      <Label
        x={FRONT_X + CARD_W + 4}
        y={ROW_Y + 84 - 40}
        w={LAQI_X - FRONT_X - CARD_W - 8}
        text="serves now"
        color={C.viotx}
        frame={frame}
        from={372}
        align="center"
      />
      <Label
        x={frontCx + 16}
        y={contractMid - 40}
        text="defines"
        color={C.palem}
        frame={frame}
        from={274}
      />
      <Label
        x={backCx - 16 - 120}
        y={contractMid - 40}
        w={120}
        text="defines"
        color={C.palem}
        frame={frame}
        from={274}
        align="center"
      />

      {/* captions */}
      <Caption text="The frontend is ready. The API isn't." frame={frame} from={18} to={108} />
      <Caption text="One contract. Two teams moving at once." frame={frame} from={340} />
    </Fade>
  )
}
