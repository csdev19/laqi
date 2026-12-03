# @laqi/video

Remotion project that renders laqi's intro video (`LaqiIntro`, 1920x1080, 30 fps, 49.4 s). The code
is the source of truth: rendered files are never committed, because any commit can render them
again.

| Scene           | Time      | What it shows                                                                                   |
| --------------- | --------- | ----------------------------------------------------------------------------------------------- |
| `DiagramScene`  | 0-15 s    | The site's before/after diagram: the frontend blocked, the TypeScript contract, laqi serving it |
| `TerminalScene` | 15-27 s   | A coding agent calling laqi's MCP tools (`create_endpoint`, `generate_data`)                    |
| `TodoScene`     | 27-37 s   | A todo app next to laqi's request log, then a response flipped to 500                           |
| `CloseScene`    | 37-49.4 s | `API_URL` switches to the real API, laqi fades out, `npx laqi`                                  |

## Scripts

```bash
bun run studio                 # preview and scrub in Remotion Studio
bun run render                 # 1080p to out/laqi-intro.mp4
bun run render:4k              # same, --scale=2, to out/laqi-intro-4k.mp4
bun run still 240              # one frame to out/still.png
bun run check-types
```

## Colors and fonts

`src/theme.ts` mirrors the hexes it needs from `packages/tokens/src/tokens.css`, the only file
allowed to hold them. `src/theme.test.ts` fails if a mirrored value drifts. Green is a real,
permanent party; violet is laqi, the one temporary thing, and it is what fades at the end.
Fonts are JetBrains Mono and Source Serif 4 from `@fontsource`, loaded before the first frame by
`src/useBrandFonts.ts`.

## Publishing

Rendered files live in `out/` (gitignored). Name the master `laqi-intro-<short-sha>.mp4` after the
commit it was rendered from. The published copy lives on YouTube.
