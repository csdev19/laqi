import { Caption, Fade, LogoMark, PartyCard } from '../parts'
import { C, MONO, SERIF, ease, prog } from '../theme'

export const CLOSE_FRAMES = 372

// Beats, in frames local to this scene. Each one finishes before the next starts.
const T = {
  caption: 24, // b
  strike: [48, 62], // c: a line draws across the old URL
  typeFrom: 70, // c: the new URL types in
  retract: [108, 130], // d: the violet line erases back toward the frontend
  route: [138, 180], // e: a green line goes around laqi to the real API
  inactive: [186, 204], // f: laqi goes grey, then holds for ~1 s
  fade: [236, 254], // g: laqi fades out
  settle: [254, 272], // g: the elbow becomes a straight line
  final: 290, // h
} as const

const OLD_URL = 'http://localhost:3000'
const NEW_URL = 'https://api.my-app.com'
const CHAR_W = 31.2 // 52px JetBrains Mono

const ROW_Y = 490
const MID_Y = ROW_Y + 84
const FRONT_R = 560
const LAQI_L = 730
const REAL_L = 1360
const BELOW_Y = ROW_Y + 168 + 90

export function CloseScene({ frame }: { frame: number }) {
  const strike = prog(frame, T.strike[0], T.strike[1])
  const newChars = Math.max(0, Math.floor((frame - T.typeFrom) * 0.8))
  const newUrl = NEW_URL.slice(0, newChars)
  const retract = prog(frame, T.retract[0], T.retract[1])
  const route = prog(frame, T.route[0], T.route[1])
  const inactive = prog(frame, T.inactive[0], T.inactive[1])
  const gone = prog(frame, T.fade[0], T.fade[1])
  const settle = prog(frame, T.settle[0], T.settle[1])
  const demoOut = prog(frame, T.final - 14, T.final - 2)
  const final = ease({ frame, delay: T.final })
  const urlLeft = 960 - ((8 + NEW_URL.length) * CHAR_W) / 2
  const oldOpacity = frame < T.typeFrom ? 1 - 0.65 * prog(frame, T.strike[1], T.strike[1] + 8) : 0
  const laqiOpacity = 1 - gone

  return (
    <Fade frame={frame} duration={CLOSE_FRAMES} fadeOut={false}>
      <div style={{ opacity: 1 - demoOut }}>
        <div
          style={{
            position: 'absolute',
            top: 130,
            left: urlLeft,
            fontFamily: MONO,
            fontSize: 52,
            fontWeight: 700,
            whiteSpace: 'pre',
            height: 70,
          }}
        >
          <span style={{ color: C.dim }}>API_URL=</span>
          <span style={{ position: 'relative', opacity: oldOpacity, color: C.viotx }}>
            {frame < T.typeFrom ? OLD_URL : ''}
            <span
              style={{
                position: 'absolute',
                left: -6,
                top: 34,
                height: 5,
                width: (OLD_URL.length * CHAR_W + 12) * strike,
                background: C.mag,
              }}
            />
          </span>
          <span style={{ color: C.mint }}>{newUrl}</span>
        </div>

        <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
          {/* a. frontend -> laqi, violet; d. retracts toward the frontend */}
          <path
            d={`M${FRONT_R} ${MID_Y}H${LAQI_L}`}
            stroke={C.viol}
            strokeWidth={4}
            fill="none"
            pathLength={1}
            strokeDasharray={1}
            strokeDashoffset={retract}
            opacity={retract >= 1 ? 0 : 1}
          />
          {/* e. frontend -> real API, green, routed below laqi */}
          <path
            d={`M330 ${ROW_Y + 168}V${BELOW_Y}H1590V${ROW_Y + 168}`}
            stroke={C.mint}
            strokeWidth={4}
            fill="none"
            strokeLinejoin="round"
            pathLength={1}
            strokeDasharray={1}
            strokeDashoffset={1 - route}
            opacity={1 - settle}
          />
          {/* g. settled: a straight green line, once laqi is gone */}
          <path
            d={`M${FRONT_R} ${MID_Y}H${REAL_L}`}
            stroke={C.mint}
            strokeWidth={4}
            fill="none"
            opacity={settle}
          />
        </svg>

        <PartyCard
          kind="frontend"
          label="frontend"
          title="My app"
          tone="mint"
          style={{ left: 100, top: ROW_Y }}
        />
        <PartyCard
          kind="laqi"
          label="laqi"
          title="Mock API"
          meta="temporary"
          tone="violet"
          style={{ left: LAQI_L, top: ROW_Y, opacity: (1 - inactive) * laqiOpacity }}
        />
        <PartyCard
          kind="laqi"
          label="laqi"
          title="Mock API"
          meta="inactive"
          tone="grey"
          titleColor={C.dim}
          style={{ left: LAQI_L, top: ROW_Y, opacity: inactive * laqiOpacity }}
        />
        <PartyCard
          kind="backend"
          label="real API"
          title="Contract implemented"
          tone="mint"
          style={{ left: REAL_L, top: ROW_Y, opacity: ease({ frame, delay: 4 }) }}
        />
        <Caption
          text="Once the real API is ready, it's just a URL change."
          frame={frame}
          from={T.caption}
          to={T.final - 30}
        />
      </div>

      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 22,
          opacity: final,
          transform: `translateY(${(1 - final) * 20}px)`,
        }}
      >
        <LogoMark size={150} />
        <div style={{ fontFamily: MONO, fontSize: 130, fontWeight: 700, color: C.fg }}>
          <span style={{ color: C.dim2 }}>$ </span>npx laqi
        </div>
        <div style={{ fontFamily: SERIF, fontStyle: 'italic', fontSize: 64, color: C.palev }}>
          laqi.dev
        </div>
      </div>
    </Fade>
  )
}
