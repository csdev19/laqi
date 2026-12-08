# 02 — Discoverable language catalog and native options over MCP

| Field | Value |
| --- | --- |
| **ID** | `02` |
| **Priority** | `P0` |
| **Wave** | `Wave 2` |
| **Risk** | 🟡 Medium |
| **Depends on** | `01` |
| **Blocks** | `03` |
| **Surface / Evidence** | Requires before+after capture via cs-capture-evidence (MCP `tools/list` and `get_types` output) |
| **Workers** | `Sonnet medium` (contracts/tests) + `Haiku high` (docs count and table) — Antigravity: `Hydrogen medium` + `Flash` |
| **Suggested branch** | `feat/mcp-language-catalog` |

## Problem & evidence

An agent cannot discover what `get_types` supports: the description names
three examples, no tool lists the 27 targets or issue `01`'s native options,
and the metadata prepended as `//` comments makes the `schema` target invalid
JSON.

**Verified on HEAD (`912394e`):**

- `packages/mcp/src/server.ts:316-322`: the description says
  `any supported language` without a catalog reachable from MCP.
- `packages/mcp/src/server.ts:323-327`: the input schema is
  `endpointId`, `response` and `lang` only; issue `01`'s options cannot be
  requested.
- `packages/mcp/src/server.ts:349-359`: `origin` and diagnostics are joined
  with the code as `//` lines, so `lang: "schema"` no longer parses as JSON.
- `packages/mcp/src/stdio.test.ts:77-101`: the tool list asserts exactly 15
  names, with no language query.
- `packages/generate/src/export-types.ts:108-137`: `capabilities()` exists but
  returns target names only and no MCP tool calls it.
- `apps/site/src/content/docs/docs/ai-agents.md:3`,
  `apps/site/src/content/docs/docs/ai-agents.md:90-104`, `README.md:396-398`
  and `apps/site/src/content/docs/docs/index.md:33` still say fifteen tools.

**Concrete failure:** an agent asked for a Kotlin model calls
`get_types({ endpointId, lang: "kotlin" })` and gets a plain data class,
because it cannot know `typesOnly` and `packageName` exist; asked for JSON
Schema it receives text whose second line is invalid JSON.

## Objective & scope

**Goal:** let an agent list every target with its preset and options, request
those options on `get_types`, and always receive the code in its own content
block that is valid in the target language.

**In scope:** `languages` in `capabilities()` with name, display name,
preset and option metadata for all 27 targets; a read-only `get_languages`
tool; `typesOnly` and `options` on `get_types`; two content blocks from
`get_types`; tool-count and tool-table updates in site docs and README.

**Out of scope:**

- New codegen behavior; issue `01` owns it.
- Control-plane routes, panel changes and tool renames.
- Exposing every quicktype renderer option; only issue `01`'s allowlist.

## Solution design

### Files to touch

| Action | Path | Responsibility |
| --- | --- | --- |
| Modify | `packages/generate/src/export-types.ts` | Add `languages` to `Capabilities` |
| Modify | `packages/generate/src/print-types.ts` | Export `CODEGEN_CATALOG` with presets and option metadata |
| Modify | `packages/mcp/src/server.ts` | Add `get_languages`, extend `get_types`, split content blocks |
| Modify | `packages/mcp/src/stdio.test.ts` | Tool list and new tool behavior tests |
| Modify | `apps/site/src/content/docs/docs/ai-agents.md` | Sixteen tools, `get_languages` row |
| Modify | `apps/site/src/content/docs/docs/index.md` | Sixteen tools |
| Modify | `README.md` | Tool list and native export paragraph |

### Contracts, interfaces and options

```ts
export type LanguageCapability = {
  name: string
  displayName: string
  preset: { typesOnly: boolean; [option: string]: string | boolean }
  options: {
    name: string
    type: 'boolean' | 'string'
    values?: (string | boolean)[]
    default: string | boolean
  }[]
}
```

`Capabilities` gains `languages: LanguageCapability[]`. `get_languages`
returns `{ languages }`, sorted by `displayName`, all 27 targets; non-native
entries return `preset: { typesOnly: true }` and `options: []`.

`get_types` input additions, exactly:

```ts
typesOnly: z.boolean().optional().describe(
  'Emit declarations only. Default false for swift, kotlin and dart; ignored elsewhere.',
),
options: z.strictObject({
  swift: z.strictObject({
    accessLevel: z.enum(['internal', 'public']).optional(),
    sendable: z.boolean().optional(),
    equatable: z.boolean().optional(),
  }).optional(),
  kotlin: z.strictObject({
    framework: z.enum(['kotlinx', 'jackson', 'klaxon']).optional(),
    packageName: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/).optional(),
  }).optional(),
  dart: z.strictObject({ copyWith: z.boolean().optional() }).optional(),
}).optional()
```

The handler passes `{ typesOnly, ...options }` to `exportTypes` as the third
argument and inside the options object to `printTypes`. `get_types` returns
two blocks in this exact order:

1. `{ type: 'text', text: [origin, ...notes].join('\n') }`
2. `{ type: 'text', text: printed.code }`

`origin` and `notes` keep their current strings. Tests join both blocks for
prose assertions and read `content[1]` to parse code.

### Edge cases

| Case | Expected behavior |
| --- | --- |
| `lang: "schema"` | Block 2 parses with `JSON.parse`; block 1 carries the origin |
| No diagnostics | Two blocks still: origin block and code block |
| `options` omitted | Same code as issue `01` defaults |
| `options.swift` with `lang: "kotlin"` | Ignored; Kotlin preset applies |
| `packageName: "Com.Acme"` | `isError: true`, Zod validation before the handler |
| `typesOnly: true` with TypeScript | Ignored; output unchanged |
| `get_languages` with quicktype unavailable | Still returns the 27-entry catalog |
| Existing call with only `endpointId` | Code still returned, now as two blocks |

### Existing code to reuse

- `packages/generate/src/export-types.ts:108-137`: `Capabilities` and
  `capabilitiesEffect`; extend rather than add a parallel endpoint.
- `packages/generate/src/print-types.ts:163-177`: `supportedLanguagesEffect`
  is the source of the 27 names; build the catalog beside it.
- `packages/mcp/src/server.ts:316-360`: the current `get_types` handler and
  error mapping; edit in place.
- `packages/mcp/src/stdio.test.ts:60-75`: the `call` helper that joins blocks.
- `packages/mcp/src/stdio.test.ts:264-270`: the TypeScript export test to
  preserve.

## Decisions

| Decision | Chosen | Rejected | Owner | Status |
| --- | --- | --- | --- | --- |
| Tool name | `get_languages` | `get_capabilities`, which promises more | agent-default | review-in-PR |
| Catalog source | Static allowlist in `@laqi/generate`; non-native entries carry `preset: { typesOnly: true }` and `options: []` | Every quicktype `optionDefinitions` | agent-default | settled |
| Metadata transport | Two text blocks | JSON envelope, or `//` comments | agent-default | settled |
| Option placement | Top-level `typesOnly`, nested `options` | Everything nested | agent-default | settled |

## Execution units

### U1 — Catalog in `@laqi/generate` (`Sonnet medium` / `Hydrogen medium`)

- **Read:** `packages/generate/src/export-types.ts:108-137`,
  `packages/generate/src/print-types.ts:163-177`
- **TDD first:** Assert `capabilities().languages` has 27 entries, `swift`
  has `preset.sendable === true`, and `kotlin` lists `framework` with
  `['kotlinx', 'jackson', 'klaxon']`; confirm it fails.
- **Edit:** Export `CODEGEN_CATALOG`; build `Capabilities.languages` from it
  plus `supportedLanguagesEffect`, sorted by `displayName`.
- **Check:** `bun x vitest run packages/generate/src/export-types.test.ts` → exit `0`.
- **Stop & escalate if:** issue `01` did not land `NATIVE_PRESETS` or `CodegenOptions`; return `blocked`.

### U2 — `get_types` options and content blocks (`Sonnet medium` / `Hydrogen medium`)

- **Read:** `packages/mcp/src/server.ts:316-360`,
  `packages/mcp/src/stdio.test.ts:60-75`
- **TDD first:** Assert Swift `content[1].text` has `Codable`, and
  `lang: 'schema'` `content[1].text` passes `JSON.parse`; confirm both fail.
- **Edit:** Add the two inputs, forward them, return the two blocks.
- **Check:** `bun x vitest run packages/mcp/src/stdio.test.ts` → exit `0`.
- **Stop & escalate if:** the bundled Zod lacks `z.strictObject`; return `blocked`.

### U3 — `get_languages` tool (`Sonnet medium` / `Hydrogen medium`)

- **Read:** `packages/mcp/src/server.ts:98-120`,
  `packages/generate/src/export-types.ts:108-137`
- **TDD first:** Assert the tool list contains `get_languages` and the
  no-argument call returns 27 languages including `swift`; confirm it fails
  with an unknown-tool error.
- **Edit:** Register the read-only tool calling `capabilities()`, return `{ languages }`.
- **Check:** `bun x vitest run packages/mcp/src/stdio.test.ts` → exit `0`.
- **Stop & escalate if:** `capabilities()` cannot be imported without changing the barrel; return `blocked`.

### U4 — Docs count and table (`Haiku high` / `Flash`)

- **Read:** `apps/site/src/content/docs/docs/ai-agents.md:1-110`,
  `apps/site/src/content/docs/docs/index.md:25-40`, `README.md:390-405`
- **TDD first:** No code test; the check is the site build and content lint.
- **Edit:** Replace `fifteen` with `sixteen`, add the `get_languages` row
  with the exact text `List every export target with its native preset and
  the options it accepts.`, and add the name to the README list between
  `get_state` and `get_types`.
- **Check:** `bun scripts/site/content-lint.ts apps/site/src` → exit `0`.
- **Stop & escalate if:** the cited strings are absent; return `blocked` with the text found.

### U5 — Independent verification (`Sonnet medium` / `Hydrogen medium`)

- **Read:** the branch diff against `AC1` to `AC8` and the edge cases.
- **Edit:** Fix only real findings in `## Files to touch`.
- **Check:** every command in `## Verification` exits `0`.
- **Stop & escalate if:** a fix would change a settled decision or expand the allowlist.

## Acceptance criteria

- [ ] **AC1** `capabilities().languages` has 27 sorted entries, each native
      entry with a `preset` and its full option list.
- [ ] **AC2** `get_languages` is advertised, read-only, takes no input, and
      returns the 27-language catalog.
- [ ] **AC3** `get_types` accepts `typesOnly` and the three `options`
      objects with the exact types above.
- [ ] **AC4** Swift defaults return `Codable`; `typesOnly: true` returns none.
- [ ] **AC5** `lang: "schema"` returns `content[1]` that parses as JSON.
- [ ] **AC6** The stdio tool list contains 16 tools including `get_languages`.
- [ ] **AC7** The site says "sixteen tools" and lists `get_languages` in its
      table; the README names it.
- [ ] **AC8** `bun run check:ci`, `bun run check-types` and `bun run test` exit `0`.

## Verification

Run from the repo root:

```sh
bun x vitest run packages/mcp/src/stdio.test.ts packages/generate/src/export-types.test.ts
bun run check-types
bun run check:ci
bun run test
bun run build --filter=@laqi/site
bun scripts/site/content-lint.ts apps/site/src
```

- **Before fix:** `get_languages` is not in `tools/list`; the schema export
  starts with `//` and `JSON.parse` throws.
- **After fix:** all commands exit `0` and the new stdio assertions pass.

## Risks & gotchas

- **Two blocks break naive clients:** a client reading only `content[0]`
  sees metadata. The site table must say code is the second block.
- **Catalog drift:** assert the catalog names equal `supportedLanguages()`;
  otherwise a quicktype upgrade silently advertises a vanished target.
