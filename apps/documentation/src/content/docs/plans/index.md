---
title: Implementation plans
---

# Implementation plans

Latest proposals, all dated 2026-12-04 and all **Proposed** (nothing implemented):

- [Plan 18 — The request log over MCP](/plans/2026-12-04-18-request-log-over-mcp/):
  `get_requests` and `clear_requests`, so an agent can see what the frontend called.
- [Plan 19 — Mini state: resettable collections](/plans/2026-12-04-19-mini-state-collections/):
  POST appends, GET lists, DELETE removes, with a reset. Needs
  [ADR-0014](/decisions/0014-mini-state-collections/).
- [Plan 20 — Proxy unmatched routes to a real API](/plans/2026-12-04-20-proxy-unmatched-routes/):
  mocks answer from laqi, the rest passes through. Needs
  [ADR-0015](/decisions/0015-proxy-unmatched-routes/).

Plans 16 and 17 are the October housekeeping and fixes plans; [Plan 16 — Docs housekeeping](/plans/2026-10-07-16-docs-housekeeping/).
It brings these docs back in line with `main`, and proposes deriving the status
column below from PR state instead of maintaining it by hand. Until that lands,
the column is hand-maintained: last checked against `gh pr list` on
**2026-10-07** (rows 18-20 are dated 2026-12-04 and **Proposed**).

v2.0.0 was built in six plans (plan 2 was split in two so each could close with
its own PR). Each one produces working software that can be tested on its own,
and they run in order.

**All six are done**, and the result went through an
[adversarial audit](/plans/v2-audit/) in two rounds: 26 findings, all
closed. Further plans, built on top of the finished v2.0.0, are below the
table. Plans from 6 onward are post-v2.0.0 work.

| #   | Plan                                                                      | Delivers                                                                                                                                                                                                                                                                   | Status                                                       |
| --- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| 1   | [Foundation and mock server](/plans/2026-08-24-01-foundation-and-server/) | `laqi` runs and serves mocks from `laqi.json` or `laqi/`, with validation, hot-reload and the four resolution layers. Plus `laqi migrate`. **13 tasks, ~95 tests.** Audited: [audit](/plans/plan-01-audit/).                                                               | **Merged** — [PR #1](https://github.com/csdev19/laqi/pull/1) |
| 2a  | [Control plane](/plans/2026-08-24-02a-control-plane/)                     | `/__laqi/api/*` (endpoint CRUD, state, scenarios, status) and a live SSE request stream, on `packages/server`. The structural separation Plan 4 needs in order to keep `/__laqi` off the tunnel (H1) — the blocking itself is that plan's job. **11 tasks, 50 new tests.** | **Merged** — [PR #3](https://github.com/csdev19/laqi/pull/3) |
| 2b  | [Web editor](/plans/2026-08-25-02b-web-editor/)                           | `packages/editor` (React + Vite), served at `/__laqi`, consuming 2a's contract. Closes two gaps in 2a's request event (no-route emitted nothing, the path was the route pattern). **37 panel tests.**                                                                      | **Merged** — [PR #4](https://github.com/csdev19/laqi/pull/4) |
| 3   | [MCP server](/plans/2026-08-25-03-mcp-server/)                            | `packages/mcp` and `laqi mcp`: nine tools over stdio, including `import_openapi`. Closes three write-validation holes ADR-0006 warned about. **62 tests, 14 over real stdio.**                                                                                             | **Merged** — [PR #5](https://github.com/csdev19/laqi/pull/5) |
| 4   | [Public URL](/plans/2026-08-25-04-public-url/)                            | `laqi --share` via cloudflared. H1 closed by architecture: a second listener that mounts only the mocks is what the tunnel sees. Bearer token, restricted CORS, rate limiting. **Verified live.**                                                                          | **Merged** — [PR #6](https://github.com/csdev19/laqi/pull/6) |
| 5   | [Docs and packaging](/plans/2026-08-25-05-packaging/)                     | A tsdown build: one package with the panel inside it, verified from a real tarball on plain Node with bun off the PATH. Closes the SSE leak that had been deferred.                                                                                                        | **Merged** — [PR #7](https://github.com/csdev19/laqi/pull/7) |

Further plans, past v2.0.0 itself, build on top of it:

| #   | Plan                                                                               | Delivers                                                                                                                                                                                                                                                                                                                                                              | Status                                                                                                                                                                                 |
| --- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6   | [Data generators](/plans/2026-08-27-06-data-generators/)                           | Types in 27 languages derived from live response data, and seeded mock data generated from a pasted TypeScript model — both from the panel, the control-plane API and MCP tools. Audited: [audit and backlog](/plans/plan-06-audit/) — 11 findings, the five High ones fixed.                                                                                         | **Merged** — [PR #16](https://github.com/csdev19/laqi/pull/16)                                                                                                                         |
| 7   | [Release and publishing](/plans/2026-08-28-07-release-and-publication/)            | release-please with a single version line, a tag-triggered npm publish on the `beta` dist-tag, and a PR gate for format, lint, types and tests. Decided in [ADR-0010](/decisions/0010-release-and-npm/). The `beta` dist-tag was dropped before merge — v2 shipped as plain `2.0.0`.                                                                                  | **Merged** — PRs [#19](https://github.com/csdev19/laqi/pull/19) / [#31](https://github.com/csdev19/laqi/pull/31)                                                                       |
| 8   | [Terminal output, stage 1](/plans/2026-08-28-08-terminal-output/)                  | One rendering layer for start, failures and goodbye, plus the session counters the summary reads. Designed in [terminal-output](/design/terminal-output/). Stage 2 is [Plan 13](/plans/2026-09-02-13-terminal-request-stream/).                                                                                                                                       | **Merged** — [PR #21](https://github.com/csdev19/laqi/pull/21)                                                                                                                         |
| 9   | [English migration](/plans/2026-08-29-09-english-migration/)                       | Code comments, the docs tree and every user-facing surface moved to English, per [ADR-0009](/decisions/0009-no-i18n/).                                                                                                                                                                                                                                                | **Merged** — [PR #32](https://github.com/csdev19/laqi/pull/32)                                                                                                                         |
| 10  | [laqi.dev, first slice](/plans/2026-08-29-10-laqi-dev-site/)                       | `apps/site`: the landing page, three docs pages, shared design tokens in `packages/tokens`, and deploy to Cloudflare Pages on merge to `main`.                                                                                                                                                                                                                        | **Merged** — [PR #33](https://github.com/csdev19/laqi/pull/33)                                                                                                                         |
| 11  | [Response scaffolding on create](/plans/2026-09-02-11-response-scaffolding/)       | A status combobox that names every code it offers, and a one-click scaffold of the response family a method and path shape imply — panel and MCP, from one definition in `@laqi/schema`.                                                                                                                                                                              | **Merged** — [PR #54](https://github.com/csdev19/laqi/pull/54)                                                                                                                         |
| 12  | [Package-manager toggle](/plans/2026-09-02-12-package-manager-toggle/)             | npm / pnpm / yarn / bun on laqi.dev, swapped in place and remembered, from one verified command matrix. Task 1 is running every command before any copy is written.                                                                                                                                                                                                   | **In review** — [PR #55](https://github.com/csdev19/laqi/pull/55), open                                                                                                                |
| 13  | [Terminal output, stage 2](/plans/2026-09-02-13-terminal-request-stream/)          | The request stream in the terminal and the four keys stage 1 could not advertise (`o` `s` `c` `q`), plus `via public` on streamed requests. The QR is deferred.                                                                                                                                                                                                       | **In review** — [PR #56](https://github.com/csdev19/laqi/pull/56), open                                                                                                                |
| 14  | [JSON Schema and adapters](/plans/2026-09-07-14-json-schema-adapters/)             | JSON Schema (draft 2020-12) replaces the experimental generation metadata. A response stores the schema its body came from, regenerates from it, and refuses a blind overwrite. Schemas come from pasted TypeScript, JSON Schema, OpenAPI or the project's own code through Standard JSON Schema. Contracts in [json-schema-adapters](/design/json-schema-adapters/). | **Merged** — spec [#62](https://github.com/csdev19/laqi/pull/62), phases 1–2 [#64](https://github.com/csdev19/laqi/pull/64), phases 3–6 [#65](https://github.com/csdev19/laqi/pull/65) |
| 15  | [laqi.dev correctness fixes](/plans/2026-10-01-15-page-truth-fixes/)               | The eight correctness defects the [2026-10-01 page audit](/product/page-audit-2026-10-01/) found live on laqi.dev — empty demo placeholders, a wrong MCP tool count, two hero badges contradicted by the page itself, YAML advertised where only JSON is accepted, and a version badge stale by construction. Positioning and new sections are excluded by design.    | **Merged** — [PR #68](https://github.com/csdev19/laqi/pull/68)                                                                                                                         |
| 16  | [Docs housekeeping](/plans/2026-10-07-16-docs-housekeeping/)                       | The roadmap, this status column and the spec headers brought back in line with `main`, plus a proposal to derive this column from PR state.                                                                                                                                                                                                                           | **In review**                                                                                                                                                                          |
| 17  | [Post-2.1.0 code fixes](/plans/2026-10-07-17-post-210-fixes/)                      | `laqi mcp` reports the real version; OpenAPI `int64` stays inside the safe-integer range; a bound outside an integer format's width is refused instead of generating out-of-range values.                                                                                                                                                                             | **In review**                                                                                                                                                                          |
| 18  | [The request log over MCP](/plans/2026-12-04-18-request-log-over-mcp/)             | `get_requests` and `clear_requests`: a bounded in-memory request log in the server, with request bodies redacted, reached by the MCP process over the control plane.                                                                                                                                                                                                  | **Proposed**                                                                                                                                                                           |
| 19  | [Mini state: resettable collections](/plans/2026-12-04-19-mini-state-collections/) | An endpoint opts in to a named in-memory collection seeded from its default response; POST/PUT/PATCH/DELETE/GET behave like a table; `reset_state`, the panel and a restart re-seed it.                                                                                                                                                                               | **Proposed** — [ADR-0014](/decisions/0014-mini-state-collections/)                                                                                                                     |
| 20  | [Proxy unmatched routes](/plans/2026-12-04-20-proxy-unmatched-routes/)             | An opt-in upstream: mocks answer from laqi, everything else is forwarded, logged as proxied; `--share --public` with a proxy is refused.                                                                                                                                                                                                                              | **Proposed** — [ADR-0015](/decisions/0015-proxy-unmatched-routes/)                                                                                                                     |

## Why this order

Plan 1 is the only one that depends on nothing, and everything else depends on
it: the control plane, the MCP server and the tunnel all operate on the route
table and the state store that `packages/core` builds.

Plan 1 is also **a usable product on its own**: a correct mock server, with
v1's twelve defects fixed and the new format. If everything stopped after it,
what remained would still be worth having.

Each plan was written once the previous one had been executed, never before —
so each one builds on real code rather than on assumptions.

## Context every plan assumes

- [ADRs](../decisions/) — the structural decisions
- [Concepts](../concepts/) — the three writers and state resolution
- [Control panel design](../design/) — above all [design](/design/design/)
  (API contracts) and [state-model](/design/state-model/)
- [Design review](/design/review-vs-decisions/) — the 13 findings, split
  across the plans they belong to

## Coverage of v1's twelve defects

All twelve from the [analysis](/v1-analysis/) are closed in Plan 1, except one:

| Defect                                 | Where                                               |
| -------------------------------------- | --------------------------------------------------- |
| A — state leaking between requests     | Task 10 (`structuredClone`, with a regression test) |
| B — `return` where `continue` belonged | Tasks 4 and 6 (per-key validation)                  |
| C — hung request                       | Tasks 9 and 10 (every path ends in a response)      |
| D — collision between files            | Task 7                                              |
| E — `(generate:uid)` never implemented | **Outside Plan 1** — templating in a later plan     |
| F — watcher with a hardcoded path      | Task 12 (comes from the config)                     |
| G — only listened for `change`         | Task 12 (`add`/`change`/`unlink`, with tests)       |
| H — concurrent restarts, EADDRINUSE    | Task 12 (debounce + hot-swap, with a test)          |
| I — status codes as strings            | Tasks 2 and 13                                      |
| J — `yargs` declared and unused        | Task 12 (`node:util.parseArgs`, zero dependencies)  |
| K — `nodemon` in `dependencies`        | Task 1                                              |
| L — no tests at all                    | The whole plan (TDD throughout)                     |
