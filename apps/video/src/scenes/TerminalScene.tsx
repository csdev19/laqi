import { Caption, Fade, Window, typed } from '../parts'
import { C, MONO, ease, prog } from '../theme'

export const TERMINAL_FRAMES = 375

const PROMPT = '> build the todo list against a mock API'

type Tool = { name: string; arg: string; at: number }
const TOOLS: Tool[] = [
  { name: 'create_endpoint', arg: 'GET /todos', at: 150 },
  { name: 'create_endpoint', arg: 'POST /todos', at: 185 },
  { name: 'generate_data', arg: 'Todo × 12', at: 220 },
]
const READY_AT = 265

function Line({ frame, at, children }: { frame: number; at: number; children: React.ReactNode }) {
  const p = ease({ frame, delay: at })
  return (
    <div style={{ opacity: p, transform: `translateY(${(1 - p) * 10}px)`, marginTop: 14 }}>
      {children}
    </div>
  )
}

export function TerminalScene({ frame }: { frame: number }) {
  const typedPrompt = typed(PROMPT, frame, 28, 1.1)
  const typing = typedPrompt.length < PROMPT.length
  const cursorOn = Math.floor(frame / 15) % 2 === 0
  const win = ease({ frame, delay: 2 })

  return (
    <Fade frame={frame} duration={TERMINAL_FRAMES}>
      <Window
        title="claude — my-app"
        center
        style={{
          left: 300,
          top: 110,
          width: 1320,
          height: 720,
          opacity: win,
          transform: `translateY(${(1 - win) * 30}px)`,
        }}
      >
        <div style={{ padding: '36px 44px', fontSize: 31, lineHeight: 1.4, color: C.fg }}>
          <div style={{ color: C.fg }}>
            {typedPrompt}
            {(typing || cursorOn) && <span style={{ color: C.viol }}>▌</span>}
          </div>

          <Line frame={frame} at={100}>
            <span style={{ color: C.dim }}>
              I'll mock the API first, so the UI has something real to call.
            </span>
          </Line>

          {TOOLS.map((t) => (
            <Line key={t.arg} frame={frame} at={t.at}>
              <span style={{ color: C.viol }}>●</span> <span style={{ color: C.viotx }}>laqi</span>
              <span style={{ color: C.dim2 }}> · </span>
              <span style={{ color: C.fg }}>{t.name.padEnd(16)}</span>
              <span style={{ color: C.palem }}>{t.arg}</span>
            </Line>
          ))}

          <Line frame={frame} at={READY_AT}>
            <span style={{ color: C.mint }}>✓ mock API live on http://localhost:3000</span>
          </Line>
        </div>
      </Window>
      <div
        style={{
          position: 'absolute',
          left: 300,
          top: 850,
          width: 1320,
          textAlign: 'right',
          fontFamily: MONO,
          fontSize: 22,
          color: C.faint,
          opacity: prog(frame, 120, 140),
        }}
      >
        MCP tools: create_endpoint · generate_data · set_response · …
      </div>
      <Caption text="Your agent builds the API it needs — over MCP." frame={frame} from={90} />
    </Fade>
  )
}
