import { Composition } from 'remotion'
import { FPS } from './theme'
import { LaqiIntro, INTRO_FRAMES } from './LaqiIntro'

export function Root() {
  return (
    <Composition
      id="LaqiIntro"
      component={LaqiIntro}
      durationInFrames={INTRO_FRAMES}
      fps={FPS}
      width={1920}
      height={1080}
    />
  )
}
