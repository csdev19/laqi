# Execution plan — AI-first native frontend integration

- **Base commit:** `912394e` (`main`)
- **Plan branch:** `plan/ai-mobile-native-integration`
- **Generated:** 2026-12-08
- **Lifecycle:** Ephemeral execution plan living on Draft PR branch `plan/ai-mobile-native-integration`. Once all issue PRs merge into `main`, absorb surviving facts into the affected `docs/features/*.md` docs (`cs-document-feature`), close the Draft PR, and delete the branch.

## Problems

laqi already closes half the loop for an AI agent: fifteen MCP tools read and
write mocks, `get_types` exports the live response model to 27 languages, and
`generate_data` turns a TypeScript type, JSON Schema or OpenAPI document into
mock bodies. Web and TypeScript teams can use that end to end.

Native teams cannot. `get_types` returns Swift, Kotlin and Dart sources that do
not serialize: no `Codable` conformance, no `@Serializable`, no `fromJson`.
An agent asked for a mobile model gets code that does not compile against the
JSON it just fetched, so it either abandons laqi or hand-writes the layer the
tool was supposed to produce.

The MCP surface hides what it supports. `get_types` says "any supported
language" and names three examples; nothing over MCP lists the 27 targets or
the per-language options, so an agent guesses a language name. The metadata
laqi prepends to every export is a `//` comment, which turns the `schema`
target into invalid JSON.

Reachability is missing too. The setup prompt teaches one address,
`http://127.0.0.1:8000`, and forbids `--share` and non-loopback hosts. An
Android emulator needs `10.0.2.2`, a physical device needs the LAN address or
the tunnel, and both platforms block cleartext HTTP until configured, so a
mobile app fails at the first request while the agent debugs the app instead
of the setup.

What already works and must not regress: the fifteen existing tools, the
TypeScript export path, the panel's language picker, the 27-language catalog
itself, and every current test in `packages/mcp` and `packages/generate`.

### Root causes

- **Plain-type-only codegen:** `packages/generate/src/print-types.ts:88` passes
  `{ 'just-types': 'true' }` to quicktype for every target, and
  `packages/generate/src/print-types.ts:42-60` has no parameter to change it,
  so serialization is structurally unreachable from the panel or MCP.
- **Undiscoverable catalog:** `packages/mcp/src/server.ts:316-322` describes
  languages in prose and `packages/mcp/src/server.ts:323-327` accepts only
  `endpointId`, `response` and `lang`; `capabilities()` at
  `packages/generate/src/export-types.ts:108-137` exists but no MCP tool calls
  it.
- **Metadata mixed into code:** `packages/mcp/src/server.ts:349-359` joins the
  origin and diagnostics with the code as `//` lines, invalidating the
  `schema` target.
- **Loopback-only guidance:** `apps/site/src/content/docs/docs/ai-agents.md:74-82`
  and `README.md:353-365` teach one loopback address with no platform branch,
  and no page covers emulator hosts, iOS ATS or Android cleartext.

## Objective

Make laqi produce a serializable model out of the box for Swift, Kotlin and
Dart, make the language catalog and its options discoverable over MCP, and
document how a mobile or desktop client reaches the mock server, so an agent
can take an endpoint from mock to compiling native client without guessing.

### Plan-level success criteria

- [ ] `get_types` with `lang: "swift"` returns a `Codable`, `Sendable` struct
      with `CodingKeys` and an initializer, and likewise ships working Kotlin
      `@Serializable` and Dart `@JsonSerializable()` output.
- [ ] An agent can call `get_languages` and see all 27 targets with their
      presets and accepted options, and pass those options to `get_types`.
- [ ] `get_types` with `lang: "schema"` returns JSON that parses.
- [ ] `/docs/native-clients/` maps iOS, Android and desktop to a reachable
      address and shows the ATS and cleartext exceptions.
- [ ] `bun run test`, `bun run check-types`, `bun run check:ci` and the site
      build stay green.

### Out of scope / deferred

- **Native model paste in `generate_data`:** Swift and Kotlin sources are not
  parsed into mock bodies; the JSON Schema and OpenAPI paths already carry a
  native model across, so this waits for a real request.
- **Panel toggle for `typesOnly`:** the panel keeps its language picker and
  silently gains the native defaults; a UI control is a separate design.
- **Moshi and Gson:** quicktype-core 26 ships only `jackson`, `klaxon` and
  `kotlinx` for Kotlin, so those two cannot be offered without a different
  generator.
- **Generated sample projects, mobile CI jobs and framework networking code:**
  the plan documents the transport rules, it does not ship an app.
- **Changes to `generate_data`, mock file format or the control-plane routes:**
  untouched by every issue here.

## Shared invariants

- **TypeScript output is frozen:** `lang: "typescript"`,
  `typescript-zod` and `typescript-effect-schema` must stay byte-identical to
  `main`; options are accepted and ignored.
- **Non-native targets keep `just-types`:** every language other than Swift,
  Kotlin and Dart keeps today's plain-declaration output.
- **Backwards compatibility by default:** existing MCP calls with only
  `endpointId` and `lang` keep working; `get_types` still returns the code,
  now in its own content block.
- **One source of truth for the catalog:** the language list and its options
  live in `@laqi/generate`; `packages/mcp` consumes them and never duplicates
  them.
- **Diagnostics are warnings:** the Kotlin `java.time` caveat informs, it does
  not fail an export.
- **Tool count is stated once per file:** the two site pages move from fifteen
  to sixteen tools, and the README tool list gains `get_languages`.
- **No production code on the plan branch:** `plan/ai-mobile-native-integration`
  carries only `docs/plans/2026-12-08-ai-native-frontend/`.

## Execution waves

```mermaid
flowchart LR
  I01["01: Native codegen presets"] --> I02["02: MCP language catalog"]
  I02 --> I03["03: Native client setup guide"]
```

| Wave   | Issues | Parallelizable?                                       | Gate before next wave                                                    |
| ------ | ------ | ----------------------------------------------------- | ------------------------------------------------------------------------ |
| Wave 1 | `01`   | Yes, alone in its wave (it rewrites `print-types.ts`) | `packages/generate` tests, `bun run check-types` and `bun run test` pass |
| Wave 2 | `02`   | No, depends on `01`'s preset table                    | `packages/mcp` stdio tests and the site content lint pass                |
| Wave 3 | `03`   | No, depends on `01` and `02`                          | Site build and linkinator pass                                           |

## Issue index

| ID  | Issue doc                                                                                      | Priority | Wave   | Risk      | Depends on | Workers        | Outcome                                                                                       | Status                                                           |
| --- | ---------------------------------------------------------------------------------------------- | -------- | ------ | --------- | ---------- | -------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 01  | [01 — Native codegen presets for Swift, Kotlin and Dart](./01-native-codegen-presets.md)       | P0       | Wave 1 | 🟡 Medium | None       | Sonnet + Haiku | Native targets emit serializable models by default, with `typesOnly` as the escape hatch      | Done (https://github.com/csdev19/laqi/pull/105)                  |
| 02  | [02 — Discoverable language catalog and native options over MCP](./02-mcp-language-catalog.md) | P0       | Wave 2 | 🟡 Medium | 01         | Sonnet + Haiku | `get_languages` lists 27 targets and options; `get_types` returns valid code in its own block | Done (https://github.com/csdev19/laqi/pull/106, stacked on #105) |
| 03  | [03 — Native client setup guide and AI setup prompt](./03-native-client-setup.md)              | P1       | Wave 3 | 🟢 Low    | 01, 02     | Sonnet + Haiku | One page maps iOS, Android and desktop to a reachable address with transport exceptions       | Done (https://github.com/csdev19/laqi/pull/108, stacked on #106) |

## Decisions for owner review

Decisions marked `review-in-PR` across the issue docs. Approve or veto in PR
comments before starting execution; the default applies if uncontested.

| Issue | Decision                 | Default choice                                                               | Alternative                                         | Owner call                              |
| ----- | ------------------------ | ---------------------------------------------------------------------------- | --------------------------------------------------- | --------------------------------------- |
| 01    | Native target defaults   | Serializable models for Swift, Kotlin and Dart; every other target unchanged | Plain types plus an opt-in flag                     | [ ] Confirm default / comment to change |
| 01    | Kotlin package name      | `laqi.generated`                                                             | `quicktype`, which leaks the generator name         | [ ] Confirm default / comment to change |
| 02    | Catalog tool shape       | `get_languages`, static allowlist in `@laqi/generate`                        | `get_capabilities` exposing every quicktype option  | [ ] Confirm default / comment to change |
| 03    | Physical-device guidance | `--share` on untrusted networks, `--host 0.0.0.0` on a trusted LAN           | Always `--host`, which serves unauthenticated mocks | [ ] Confirm default / comment to change |

## Execution prompt

```text
Execute the approved implementation plan in this repository from plan branch plan/ai-mobile-native-integration.

Start here:
1. Ensure plan/ai-mobile-native-integration is checked out in its own worktree (git worktree add .claude/worktrees/plan-ai-mobile-native-integration origin/plan/ai-mobile-native-integration if missing) and read .claude/worktrees/plan-ai-mobile-native-integration/docs/plans/2026-12-08-ai-native-frontend/00-overview.md in full.
2. Locate the Draft PR (gh pr list --head plan/ai-mobile-native-integration --state open) and read every owner review comment. Apply vetoes and updated decisions before writing code. If a review-in-PR decision is still contested, stop on that issue and report it instead of guessing.
3. Fetch origin/main and read the Status column in 00-overview.md so you resume cleanly and never repeat completed work.

Execution rules (do not drop anything):
- Wave order from 00-overview.md: Wave 1 issues 01; Wave 2 issues 02; Wave 3 issues 03. Waves are strictly sequential because 02 and 03 consume symbols that 01 introduces.
- For each issue, read its NN document under .claude/worktrees/plan-ai-mobile-native-integration/docs/plans/2026-12-08-ai-native-frontend/ in full before editing code.
- Topology: never edit in the main checkout. Branch each issue from origin/main in its own worktree (git worktree add .claude/worktrees/native-codegen-presets -b feat/native-codegen-presets origin/main, and likewise for feat/mcp-language-catalog and docs/native-client-setup). Stack nothing on plan/ai-mobile-native-integration; it carries only plan docs.
- Model roster (see ~/.agents/rules/model-roster.md): logic, contracts, non-trivial tests and independent diff review on Sonnet medium/high; mechanical edits, fixtures, docs wording and file sweeps on Haiku high. Give each worker the issue document and exact file ranges, never the discovery chat.
- Honor settled decisions in each issue document. Do not re-litigate them.
- TDD for every unit U1, U2 and so on: write the failing test first, confirm it fails for the stated reason, implement the smallest change that passes, then run every command in the issue's Verification section with exit codes captured directly.
- Delivery gates per issue: capture before and after evidence for the panel Copy types output and for the MCP tool list; verify every AC checkbox with concrete output; open one PR per issue following the repository PR conventions, referencing the plan branch and the plan PR, and never merge automatically.
- Persist progress after every issue: update its Status cell in 00-overview.md to In progress with the branch, Done with the PR URL, or Blocked with the reason, then commit and push plan/ai-mobile-native-integration.
- Drift and escalation: if current HEAD differs from a file:line citation, inspect the live code first. If only line numbers moved, proceed and note the delta. If the contract changed, mark the issue Blocked with the exact discrepancy and continue the independent issues in the same wave.
- Never silently skip an acceptance criterion, swallow a failing test or bypass a check.
```

## Closeout & cleanup

1. Keep the plan branch checked out in
   `.claude/worktrees/plan-ai-mobile-native-integration` while executing. After
   each issue PR opens or merges, update its `Status` cell in `## Issue index`
   to `In progress (<branch/PR>)`, `Done (<PR URL>)` or `Blocked (<reason>)`
   and push to `plan/ai-mobile-native-integration`.
2. After the final issue PR merges into `main`, run `cs-document-feature` to
   absorb surviving architecture and behavior decisions into the affected
   `docs/features/*.md` docs, then close the `plan/ai-mobile-native-integration`
   Draft PR and delete the branch.
3. If `docs/plans/2026-12-08-ai-native-frontend/` reached `main` through an
   issue PR by mistake, delete it in the closeout PR; it is an ephemeral plan.
