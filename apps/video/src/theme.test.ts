import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { C } from './theme'

const css = readFileSync(
  new URL('../../../packages/tokens/src/tokens.css', import.meta.url),
  'utf-8',
)

// theme.ts mirrors a few hexes from tokens.css so the video renders without
// a CSS pipeline. This fails the moment a mirrored value drifts.
describe('video theme mirrors tokens.css', () => {
  for (const [name, value] of Object.entries(C)) {
    it(`--${name} is ${value}`, () => {
      const match = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`))
      expect(match, `--${name} not found in tokens.css`).not.toBeNull()
      expect(match![1].toLowerCase()).toBe(value.toLowerCase())
    })
  }
})
