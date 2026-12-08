# 02 — Discoverable language catalog and native options over MCP

| Field                  | Value                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **ID**                 | `02`                                                                                                               |
| **Priority**           | `P0`                                                                                                               |
| **Wave**               | `Wave 2`                                                                                                           |
| **Risk**               | 🟡 Medium                                                                                                          |
| **Depends on**         | `01`                                                                                                               |
| **Blocks**             | `03`                                                                                                               |
| **Surface / Evidence** | Requires before+after capture via cs-capture-evidence (MCP `tools/list` and `get_types` output)                    |
| **Workers**            | `Sonnet medium` (contracts/tests) + `Haiku high` (docs count and table) — Antigravity: `Hydrogen medium` + `Flash` |
| **Suggested branch**   | `feat/mcp-language-catalog`                                                                                        |

## Problem & evidence

An agent cannot discover what `get_types` supports: the description names
three examples, no tool lists the 27 targets or issue `01`'s native options,
and the metadata prepended as `//` comments makes the `schema` target invalid
JSON.

**Verified on HEAD (`912394e`):**

- `packages/mcp/src/server.ts:316-322`: the description says
  `any supported language` without a catalog reachable from MCP;
  `:323-327` accepts `endpointId`, `response` and `lang` only.
- `packages/mcp/src/server.ts:349-359`: `origin` and diagnostics join the
  code as `//` lines, so `lang: "schema"` no longer parses as JSON.
- `packages/mcp/src/stdio.test.ts:77-101`: the tool list asserts exactly 15
  names, with no language query.
- `packages/generate/src/export-types.ts:108-137`: `capabilities()` exists but
  returns target names only and no MCP tool calls it.
- `apps/site/src/content/docs/docs/ai-agents.md:3` and `:90`,
  `apps/site/src/content/docs/docs/index.md:33` say fifteen tools;
  `README.md:396-398` lists the 15 names with no count.

**Concrete failure:** an agent asked for a Kotlin model calls
`get_types({ endpointId, lang: "kotlin" })` and gets a plain data class, not
knowing `typesOnly` and `packageName` exist; asked for JSON Schema it receives
text whose second line is invalid JSON.

## Objective & scope

**Goal:** let an agent list every target with its preset and options, request
those options on `get_types`, and receive the code in its own valid block.

**In scope:** `languages` in `capabilities()` for all 27 targets; a read-only
`get_languages` tool; `typesOnly` and `options` on `get_types`; two content
blocks from `get_types`; tool-count and tool-table updates in docs and README.

**Out of scope:**

- New codegen behavior; issue `01` owns it.
- Control-plane routes, panel changes and tool renames.
- Exposing every quicktype renderer option; only issue `01`'s allowlist.

## Solution design

### Files to touch

| Action | Path                                           | Responsibility                                                  |
| ------ | ---------------------------------------------- | --------------------------------------------------------------- |
| Create | `packages/generate/src/languages.ts`           | `LanguageCapability`, static option table and `CODEGEN_CATALOG` |
| Modify | `packages/generate/src/export-types.ts`        | Build `Capabilities.languages` and sort it                      |
| Modify | `packages/mcp/src/server.ts`                   | Add `get_languages`, extend `get_types`, split blocks           |
| Modify | `packages/mcp/src/stdio.test.ts`               | Tool list, `get_languages` and two-block tests                  |
| Modify | `apps/site/src/content/docs/docs/ai-agents.md` | Sixteen tools, `get_languages` row                              |
| Modify | `apps/site/src/content/docs/docs/index.md`     | Sixteen tools                                                   |
| Modify | `README.md`                                    | Tool list gains `get_languages`                                 |

### Contracts, interfaces and options

```ts
export type LanguageCapability = {
  name: string
  displayName: string
  /** Issue 01's namespace, so an agent can pass it back unchanged. */
  preset: { typesOnly: boolean } & CodegenOptions
  options: {
    name: string
    type: 'boolean' | 'string'
    values?: (string | boolean)[]
    default: string | boolean
  }[]
}
```

`Capabilities` gains `languages: LanguageCapability[]`. Composition:

1. `supportedLanguagesEffect` supplies all 27 `name` and `displayName`
   values; the catalog never hard-codes display names.
2. `OPTION_CATALOG` keyed by name supplies `preset` and `options`. Swift:
   `accessLevel` default `internal`, values `['internal', 'public']`,
   `sendable` default `true`, `equatable` default `false`. Kotlin:
   `framework` default `kotlinx` values `['kotlinx', 'jackson', 'klaxon']`,
   `packageName` default `laqi.generated`. Dart: `copyWith` default `false`.
3. A target absent from `OPTION_CATALOG` gets `preset: { typesOnly: true }`
   and `options: []`.
4. Sort by `displayName`; `get_languages` returns `{ languages }` as one block,
   `JSON.stringify({ languages }, null, 2)`.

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
argument and to `printTypes` in the no-schema branch. Success returns two
blocks in this order:

1. `{ type: 'text', text: [origin, ...notes].join('\n') }`: one line when there
   are no notes, since `origin` always exists (`server.ts:352-356`).
2. `{ type: 'text', text: printed.code }`.

An error keeps today's single block, `isError: true`.

### Edge cases

| Case                                 | Expected behavior                                       |
| ------------------------------------ | ------------------------------------------------------- |
| `lang: "schema"`                     | Block 2 passes `JSON.parse`; block 1 carries the origin |
| No diagnostics                       | Two blocks: origin only, then code                      |
| `packageName: "Com.Acme"`            | The SDK rejects the call before the handler runs        |
| Existing call with only `endpointId` | Code still returned, now as two blocks                  |

### Existing code to reuse

- `packages/generate/src/export-types.ts:108-137`: `Capabilities` and
  `capabilitiesEffect`, which already reads `supportedLanguagesEffect`.
- `packages/generate/src/print-types.ts:163-178`: the display-name source.
- `packages/mcp/src/server.ts:98-101`: the `registerTool` shape with
  `inputSchema: {}` and `annotations: { readOnlyHint: true }`.

## Decisions

| Decision              | Chosen                                                   | Rejected                                           | Owner         | Status       |
| --------------------- | -------------------------------------------------------- | -------------------------------------------------- | ------------- | ------------ |
| Tool name             | `get_languages`                                          | `get_capabilities`, which promises more            | agent-default | review-in-PR |
| Transport and options | Two text blocks; top-level `typesOnly`, nested `options` | JSON envelope, `//` comments, or everything nested | agent-default | settled      |

## Execution units

### U1 — Catalog in `@laqi/generate` (`Sonnet medium` / `Hydrogen medium`)

- **Read:** `packages/generate/src/export-types.ts:108-137`,
  `packages/generate/src/print-types.ts:163-178`,
  `packages/generate/src/export-types.test.ts:6-13`
- **TDD first:** `const { languages } = await capabilities()`, then assert 27
  entries, `swift.preset.sendable === true` and Kotlin `framework` values
  `['kotlinx', 'jackson', 'klaxon']`; confirm it fails without `languages`.
- **Edit:** Create `languages.ts` (type, `OPTION_CATALOG`, `catalog(names)`
  using issue `01`'s `NATIVE_PRESETS`); return it from `capabilitiesEffect`.
- **Check:** `bun x vitest run packages/generate/src/export-types.test.ts` → exit `0`.
- **Stop & escalate if:** issue `01` did not land `NATIVE_PRESETS` or `CodegenOptions`, or `supportedLanguagesEffect` no longer yields `displayName`.

### U2 — `get_types` options and content blocks (`Sonnet medium` / `Hydrogen medium`)

- **Read:** `packages/mcp/src/server.ts:316-360`,
  `packages/mcp/src/stdio.test.ts:60-75`, `:264-270`
- **TDD first:** Assert `content[1].text` has `Codable` for
  `{ endpointId: 'GET /users', lang: 'swift' }`, and passes `JSON.parse` for
  `lang: 'schema'`; confirm both fail because HEAD returns one block.
- **Edit:** Add the two inputs, forward them, return the two blocks, keep the
  one-block error path.
- **Check:** `bun x vitest run packages/mcp/src/stdio.test.ts` → exit `0`.
- **Stop & escalate if:** the bundled Zod lacks `z.strictObject`; return `blocked`.

### U3 — `get_languages` tool and tool list (`Sonnet medium` / `Hydrogen medium`)

- **Read:** `packages/mcp/src/server.ts:98-120`,
  `packages/mcp/src/stdio.test.ts:77-90`
- **TDD first:** Assert the `tools/list` names include `get_languages`, add it
  to the 16-name literal, call it with `{}` and assert 27 parsed languages;
  confirm it fails because the tool is unregistered.
- **Edit:** Register the read-only tool with `inputSchema: {}`, call
  `capabilities()` through the existing dynamic import, return the JSON block.
- **Check:** `bun x vitest run packages/mcp/src/stdio.test.ts` → exit `0`.
- **Stop & escalate if:** `capabilities()` cannot be imported without changing the barrel; return `blocked`.

### U4 — Docs count and table (`Haiku high` / `Flash`)

- **Read:** `apps/site/src/content/docs/docs/ai-agents.md:1-110`,
  `apps/site/src/content/docs/docs/index.md:25-40`, `README.md:390-405`
- **TDD first:** No code test; the site build and content lint are the check.
- **Edit:** Replace `fifteen` with `sixteen` at `ai-agents.md:3` and `:90` and
  at `index.md:33`; add a `get_languages` row after `get_types` reading
  `List every export target with its native preset and the options it
accepts.`; add the name to `README.md` between `get_state` and `get_types`.
- **Check:** `bun scripts/site/content-lint.ts apps/site/src` → exit `0`.
- **Stop & escalate if:** a `fifteen` occurrence appears outside the cited lines; return `blocked`.

### U5 — Independent verification (`Sonnet medium` / `Hydrogen medium`)

- **Read:** the branch diff against `AC1` to `AC8` and the edge cases.
- **Edit:** Fix only real findings in `## Files to touch`.
- **Check:** every command in `## Verification` exits `0`.
- **Stop & escalate if:** a fix changes a settled decision or expands the allowlist.

## Acceptance criteria

- [ ] **AC1** `capabilities().languages` has 27 sorted entries, each native
      entry with a `preset` and its full option list.
- [ ] **AC2** `get_languages` is advertised, read-only, takes no input, and
      returns the catalog as one JSON text block.
- [ ] **AC3** `get_types` accepts `typesOnly` and the three `options` objects
      with the exact types above.
- [ ] **AC4** Swift defaults return `Codable` in `content[1]`, `typesOnly: true`
      returns none, and `lang: "schema"` returns parseable JSON there.
- [ ] **AC6** The stdio tool list contains 16 tools including `get_languages`.
- [ ] **AC7** The site says "sixteen tools" and lists `get_languages` in its
      table; the README names it.
- [ ] **AC8** `bun run check:ci`, `bun run check-types` and `bun run test` exit `0`.

## Verification

Run from the repo root:

```sh
bun x vitest run packages/mcp/src/stdio.test.ts packages/generate/src/export-types.test.ts
bun run check:ci
bun run test
bun run build --filter=@laqi/site
bun scripts/site/content-lint.ts apps/site/src
```

Before the fix `get_languages` is absent from `tools/list` and the schema
export starts with `//`; after it, all commands exit `0`.

## Risks & gotchas

- **Line drift:** ranges are HEAD and issue `01` rewrites `print-types.ts`
  first; re-read the live file before editing.
- **Catalog drift:** assert the catalog names equal `supportedLanguages()`, or
  a quicktype upgrade advertises a vanished target. A client reading only
  `content[0]` sees metadata; the site table must say code is block two.
