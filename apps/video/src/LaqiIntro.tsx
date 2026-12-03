import { AbsoluteFill, Sequence, useCurrentFrame } from 'remotion'
import { Background } from './parts'
import { CLOSE_FRAMES, CloseScene } from './scenes/CloseScene'
import { DIAGRAM_FRAMES, DiagramScene } from './scenes/DiagramScene'
import { TERMINAL_FRAMES, TerminalScene } from './scenes/TerminalScene'
import { TODO_FRAMES, TodoScene } from './scenes/TodoScene'
import { sec } from './theme'
import { useBrandFonts } from './useBrandFonts'

// Scene starts: 0 s, 15 s, 27 s, 37 s. Each scene runs 15 frames past its
// slot, which is the cross-fade into the next one.
const T = { diagram: 0, terminal: sec(15), todo: sec(27), close: sec(37) }
export const INTRO_FRAMES = T.close + CLOSE_FRAMES

function At({
  from,
  duration,
  children,
}: {
  from: number
  duration: number
  children: (frame: number) => React.ReactNode
}) {
  return (
    <Sequence from={from} durationInFrames={duration}>
      <Inner>{children}</Inner>
    </Sequence>
  )
}

function Inner({ children }: { children: (frame: number) => React.ReactNode }) {
  const frame = useCurrentFrame()
  return <AbsoluteFill>{children(frame)}</AbsoluteFill>
}

export function LaqiIntro() {
  useBrandFonts()
  return (
    <AbsoluteFill>
      <Background />
      <At from={T.diagram} duration={DIAGRAM_FRAMES}>
        {(f) => <DiagramScene frame={f} />}
      </At>
      <At from={T.terminal} duration={TERMINAL_FRAMES}>
        {(f) => <TerminalScene frame={f} />}
      </At>
      <At from={T.todo} duration={TODO_FRAMES}>
        {(f) => <TodoScene frame={f} />}
      </At>
      <At from={T.close} duration={CLOSE_FRAMES}>
        {(f) => <CloseScene frame={f} />}
      </At>
    </AbsoluteFill>
  )
}
