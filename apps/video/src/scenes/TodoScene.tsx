import { Bolt, Caption, Fade, Window } from '../parts'
import { C, MONO, SERIF, alpha, ease, prog } from '../theme'

export const TODO_FRAMES = 315

type Row = { method: string; path: string; status: number; at: number }
const ROWS: Row[] = [
  { method: 'GET', path: '/todos', status: 200, at: 28 },
  { method: 'POST', path: '/todos', status: 201, at: 120 },
  { method: 'PATCH', path: '/todos/2', status: 200, at: 168 },
  { method: 'GET', path: '/todos', status: 500, at: 248 },
]
const ITEMS: { title: string; done: boolean; at: number }[] = [
  { title: 'Write the API contract', done: true, at: 42 },
  { title: 'Build the list view', done: false, at: 52 },
  { title: 'Add the empty state', done: false, at: 62 },
  { title: 'Switch to the real API', done: false, at: 72 },
  { title: 'Write the tests', done: false, at: 132 },
]
const FLIP_AT = 215
const ERROR_AT = 238
const METHOD_COLOR: Record<string, string> = { GET: C.palem, POST: C.viol, PATCH: C.warn }

function Check({ done }: { done: boolean }) {
  return (
    <span
      style={{
        width: 34,
        height: 34,
        borderRadius: 9,
        flex: 'none',
        boxSizing: 'border-box',
        border: `3px solid ${done ? C.mint : C.line2}`,
        background: done ? alpha(C.mint, 0.18) : 'transparent',
        color: C.mint,
        display: 'grid',
        placeItems: 'center',
        fontSize: 24,
        lineHeight: 1,
      }}
    >
      {done ? '✓' : ''}
    </span>
  )
}

export function TodoScene({ frame }: { frame: number }) {
  const win = ease({ frame, delay: 2 })
  const visibleRows = ROWS.filter((r) => frame >= r.at)
  const n = visibleRows.length
  const error = prog(frame, ERROR_AT, ERROR_AT + 12)
  const flip = prog(frame, FLIP_AT, FLIP_AT + 10)
  const pulse = 0.5 + 0.5 * Math.sin((frame - FLIP_AT) / 4)
  const loaded = frame >= 40

  return (
    <Fade frame={frame} duration={TODO_FRAMES}>
      <Window
        title={
          <span
            style={{ background: C.panel2, padding: '6px 22px', borderRadius: 999, color: C.fg }}
          >
            localhost:5173
          </span>
        }
        center
        style={{ left: 100, top: 100, width: 1000, height: 700, opacity: win }}
      >
        <div style={{ padding: '36px 56px', background: C.win, height: '100%' }}>
          <div
            style={{
              fontFamily: SERIF,
              fontWeight: 600,
              fontSize: 56,
              color: C.fg,
              marginBottom: 24,
            }}
          >
            My todos
          </div>
          <div style={{ position: 'relative' }}>
            <div style={{ opacity: 1 - error }}>
              {!loaded &&
                [0, 1, 2].map((i) => (
                  <div
                    key={i}
                    style={{
                      height: 34,
                      width: 300 + i * 60,
                      borderRadius: 8,
                      margin: '17px 0 17px 54px',
                      background: alpha(C.fg, 0.06 + 0.04 * Math.sin(frame / 5 + i)),
                    }}
                  />
                ))}
              {ITEMS.map((it) => {
                const p = ease({ frame, delay: it.at })
                const done = it.done || (it.title === 'Build the list view' && frame >= 175)
                return (
                  <div
                    key={it.title}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 20,
                      height: 68,
                      fontFamily: MONO,
                      fontSize: 30,
                      color: done ? C.faint : C.fg,
                      borderBottom: `2px solid ${C.line}`,
                      opacity: p,
                      transform: `translateX(${(1 - p) * 30}px)`,
                    }}
                  >
                    <Check done={done} />
                    <span style={{ textDecoration: done ? 'line-through' : 'none' }}>
                      {it.title}
                    </span>
                  </div>
                )
              })}
            </div>
            <div
              style={{
                position: 'absolute',
                inset: 0,
                opacity: error,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                paddingTop: 70,
                gap: 28,
                fontFamily: MONO,
              }}
            >
              <div style={{ fontSize: 80, color: C.red, lineHeight: 1 }}>!</div>
              <div style={{ fontSize: 32, color: C.fg }}>Couldn't load your todos</div>
              <div
                style={{
                  fontSize: 28,
                  color: C.fg,
                  border: `3px solid ${C.line2}`,
                  borderRadius: 14,
                  padding: '12px 36px',
                  background: C.panel2,
                }}
              >
                Retry
              </div>
            </div>
          </div>
        </div>
      </Window>

      <Window
        title={
          <span style={{ display: 'flex', alignItems: 'center', gap: 14, color: C.viotx }}>
            <Bolt size={22} /> laqi
          </span>
        }
        style={{
          left: 1160,
          top: 100,
          width: 660,
          height: 700,
          opacity: win,
          border: `2px solid ${C.viol}`,
          boxShadow: `0 0 60px ${alpha(C.vio, 0.3)}`,
        }}
      >
        <div style={{ padding: '24px 28px', fontSize: 27 }}>
          <div
            style={{ fontSize: 20, letterSpacing: 3, color: C.faint, textTransform: 'uppercase' }}
          >
            endpoint
          </div>
          <div
            style={{
              marginTop: 12,
              borderRadius: 14,
              boxSizing: 'border-box',
              padding: '16px 22px',
              background: flip
                ? alpha(C.mag, 0.14 + 0.1 * pulse * (frame < FLIP_AT + 40 ? 1 : 0))
                : C.panel2,
              border: `2px solid ${flip ? C.mag : C.line2}`,
              opacity: ease({ frame, delay: 20 }),
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
              <span style={{ width: 110, color: C.palem, fontWeight: 700 }}>GET</span>
              <span style={{ flex: 1, color: C.fg }}>/todos</span>
              <span>
                {flip > 0.5 ? (
                  <>
                    <span style={{ color: C.dim }}>200 → </span>
                    <span style={{ color: C.magl, fontWeight: 700 }}>500</span>
                  </>
                ) : (
                  <span style={{ color: C.mint }}>200</span>
                )}
              </span>
            </div>
            <div style={{ marginTop: 10, fontSize: 22, color: C.magtx, opacity: flip, height: 28 }}>
              ◀ response edited here
            </div>
          </div>

          <div
            style={{
              marginTop: 32,
              paddingTop: 20,
              borderTop: `2px solid ${C.line}`,
              display: 'flex',
              fontSize: 20,
              letterSpacing: 3,
              textTransform: 'uppercase',
              color: C.faint,
            }}
          >
            <span>
              requests · <span style={{ color: C.fg }}>{n}</span>
            </span>
          </div>
          <div style={{ marginTop: 6 }}>
            {visibleRows.toReversed().map((r) => {
              const p = ease({ frame, delay: r.at })
              return (
                <div
                  key={r.at}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 18,
                    height: 64,
                    padding: '0 22px',
                    opacity: p,
                    borderBottom: `2px solid ${C.line}`,
                    boxSizing: 'border-box',
                  }}
                >
                  <span style={{ width: 110, color: METHOD_COLOR[r.method], fontWeight: 700 }}>
                    {r.method}
                  </span>
                  <span style={{ flex: 1, color: C.fg }}>{r.path}</span>
                  <span style={{ color: r.status >= 500 ? C.red : C.mint }}>{r.status}</span>
                </div>
              )
            })}
          </div>
        </div>
      </Window>

      <Caption text="Edit any response. Watch every call." frame={frame} from={90} />
    </Fade>
  )
}
