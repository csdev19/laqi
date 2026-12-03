import { useEffect, useState } from 'react'
import { cancelRender, continueRender, delayRender } from 'remotion'

const FACES = [
  '400 20px "JetBrains Mono"',
  '500 20px "JetBrains Mono"',
  '700 20px "JetBrains Mono"',
  '600 60px "Source Serif 4"',
  'italic 400 60px "Source Serif 4"',
]

/** Holds the render until the @fontsource faces imported in index.ts are ready. */
export function useBrandFonts() {
  const [handle] = useState(() => delayRender('Loading the brand fonts'))
  useEffect(() => {
    Promise.all(FACES.map((f) => document.fonts.load(f)))
      .then((loaded) => {
        if (loaded.some((l) => l.length === 0)) {
          throw new Error('A brand font is missing: check the @fontsource imports in src/index.ts.')
        }
        return document.fonts.ready
      })
      .then(() => continueRender(handle))
      .catch((e) => cancelRender(e))
  }, [handle])
}
