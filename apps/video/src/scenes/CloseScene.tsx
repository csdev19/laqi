import { Fade, LogoMark, PartyCard } from '../parts'
import { C, MONO, SERIF, ease, prog } from '../theme'

export const CLOSE_FRAMES = 90

export function CloseScene({ frame }: { frame: number }) {
  const swap = prog(frame, 16, 30)
  const laqiGone = 1 - prog(frame, 22, 38)
  const demo = 1 - prog(frame, 46, 56)
  const final = ease({ frame, delay: 52 })
  const url = swap < 0.5 ? 'http://localhost:3000' : 'https://api.my-app.com'

  return (
    <Fade frame={frame} duration={CLOSE_FRAMES} fadeOut={false}>
      <div style={{ opacity: demo }}>
        <div
          style={{
            position: 'absolute',
            top: 130,
            left: 0,
            right: 0,
            textAlign: 'center',
            fontFamily: MONO,
            fontSize: 52,
            fontWeight: 700,
          }}
        >
          <span style={{ color: C.dim }}>API_URL=</span>
          <span style={{ color: swap < 0.5 ? C.viotx : C.mint }}>{url}</span>
        </div>

        <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
          {/* frontend -> laqi, violet, goes away with laqi */}
          <path d="M560 574H730" stroke={C.viol} strokeWidth={4} fill="none" opacity={laqiGone} />
          <path d="M1190 574H1360" stroke={C.viol} strokeWidth={4} fill="none" opacity={laqiGone} />
          {/* frontend -> real API, green, stays */}
          <path
            d="M560 574H1360"
            stroke={C.mint}
            strokeWidth={4}
            fill="none"
            strokeDasharray={800}
            strokeDashoffset={800 * (1 - prog(frame, 20, 40))}
            opacity={swap}
          />
        </svg>

        <PartyCard
          kind="frontend"
          label="frontend"
          title="My app"
          tone="mint"
          style={{ left: 100, top: 490 }}
        />
        <PartyCard
          kind="laqi"
          label="laqi"
          title="Mock API"
          meta="temporary"
          tone="violet"
          style={{
            left: 730,
            top: 490,
            opacity: laqiGone,
            transform: `scale(${0.9 + 0.1 * laqiGone})`,
          }}
        />
        <PartyCard
          kind="backend"
          label="real API"
          title="Contract implemented"
          tone="mint"
          style={{ left: 1360, top: 490, opacity: Math.max(ease({ frame, delay: 0 }) * 0.5, swap) }}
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
