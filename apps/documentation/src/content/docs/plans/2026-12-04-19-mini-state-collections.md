---
title: "Plan 19 — Mini state: resettable collections"
---

# Plan 19 — Mini state: resettable collections

**Date:** 2026-12-04
**Status:** Proposed. Nothing in this plan is implemented. It depends on
[ADR-0014](/decisions/0014-mini-state-collections/) being accepted.
**Scope:** An endpoint can opt in to a named in-memory collection so that
`POST` appends, `PUT`/`PATCH` update, `DELETE` removes, `GET` lists and
`GET /:id` finds or answers 404. `reset_state`, the panel and a restart
return it to its seed. No query language, no relations.

## In one minute

**What.** Mocks are static today. With a todo mock that seeds three items,
`POST /todos` answers with id 4 and `GET /todos` still lists three; `GET
/todos/999` returns the same body as `GET /todos/1`. After this plan, adding
`"collection": "todos"` to the todo endpoints makes them behave like a small
table, and `reset_state` puts it back.

**Why this shape.** The decision and the comparison with json-server and
Mockoon are in [ADR-0014](/decisions/0014-mini-state-collections/); read its
"Decision" section first, it is the specification of behaviour. In short: one
string field per endpoint, the seed is the list endpoint's `default` response,
only the `default` response is "live" (every other named response stays
canned, so the 500 and the empty list still work), the data lives in the
server's memory, and reset travels through `.laqi/state.json`.

**What the work is.**

1. Schema: the `collection` field and a random `collectionsResetToken` in state.
2. Core: validate collections at load time (a pure planner), and a pure
   in-memory store.
3. Server: the mock handler uses the store; control plane routes list and reset
   collections.
4. MCP and `Project`: `reset_state` writes a fresh reset token; `create_endpoint` and
   `update_endpoint` carry the field instead of silently deleting it.
5. Panel: a chip on collection endpoints, and "Reset all to default" resets
   data too.
6. Docs. The repository's todo example is left alone (its list body is
   wrapped, see ADR-0014); tests use a fixture project instead.

### Decisions

| Decision                                                                                                                    | Why                                                                                                                        | ADR                                                                  |
| --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `collection` is one optional string on an endpoint; operation inferred from method and path shape; seed is the list default | One word on files people already have; the three writers round-trip a string                                               | Creates [ADR-0014](/decisions/0014-mini-state-collections/)          |
| Only the `default` response is live; named non-default responses stay canned                                                | Keeps `set_response`, scenarios and `X-Laqi-Response` meaning what they mean today                                         | ADR-0014                                                             |
| Data lives in memory, resets on restart, `reset_state` and the panel                                                        | Traffic-produced data is not what [ADR-0004](/decisions/0004-state-outside-git/) protects; avoids secrets and junk on disk | ADR-0014                                                             |
| Reset reaches the server through a random `collectionsResetToken` in `.laqi/state.json`                                     | The MCP process cannot touch server memory; it already writes the file the server already reads per request                | ADR-0014                                                             |
| A hot reload keeps the data unless the seed array itself changed                                                            | Saving an unrelated mock must not wipe a session; editing the seed is a deliberate act that should show                    | ADR-0014 (rule 5)                                                    |
| The response layers and `X-Laqi-Resolved` are unchanged; a new `X-Laqi-Collection` header reports collection behaviour      | The panel maps exactly four layer names to colours ([state resolution](/concepts/state-resolution/)); a fifth would ripple | Reuses [ADR-0004](/decisions/0004-state-outside-git/) (traceability) |
| Members of an invalid collection are not served, and the error band says why                                                | Same rule as a duplicate route ([ADR-0008](/decisions/0008-multifile-and-names/)): loud, per endpoint, never fatal         | Reuses ADR-0008                                                      |

### Open questions

1. **`reset_state` resets everything, always.** A per-collection reset
   (`reset_state({ collection: "todos" })`) is easy to add. Recommendation: not
   now; one tool, one meaning.
2. **Ids.** Numeric `max + 1` when the seed ids are numbers or the seed is
   empty, a UUID when they are strings, never reused after a delete, and a
   client-sent `id` on `POST` is ignored. Is ignoring it right? A real backend
   does, which is why this plan does too.
3. **`DELETE` body.** Returns the removed item unless the default status is
   `204`. Is that the expected shape for the frontends laqi serves?
4. **A POST default body is ignored while live.** The panel will say so, but
   an agent reading `list_endpoints` could still think the body matters.
   Is a warning on load ("body ignored") worth the noise? Recommendation: no;
   the panel chip is enough.
5. **Caps.** 1,000 items per collection and 64 KiB per body are guesses made
   to bound memory under `--share`. Config fields are deferred.

### Out of scope

- Everything under "Non-goals" in [ADR-0014](/decisions/0014-mini-state-collections/):
  filtering, sorting, pagination, relations, cross-machine persistence,
  wrapped list bodies, a custom id key, per-session datasets.
- Seeding from files other than the list endpoint's default response.
- Collections for `HEAD`, `OPTIONS`, or nested routes (`/users/:id/todos`).

## Background an implementer needs

- **Static handler.** `packages/server/src/mock-app.ts` registers one Hono
  route per endpoint. It calls `resolveResponse` (`packages/core/src/resolve.ts`)
  for the layer, then applies `delay`, `headers` and a `structuredClone` of
  `body`. Every other response keeps flowing through this path unchanged.
- **Per-endpoint validation, per-key loading.** `packages/core/src/loader.ts`
  validates each `"METHOD /path"` key with `EndpointSchema` and pushes
  `LoadedEndpoint`s; failures become `LoadError`s with file and line, and the
  endpoint is not served. `route-table.ts` does the same for duplicate routes.
  `EndpointSchema` is a plain `z.object`, which **strips unknown keys**: a
  field the schema does not know is deleted the next time the writer saves.
- **The server is rebuilt on every file change.** `apps/cli/src/serve.ts`
  `reload()` rebuilds the Hono apps. Anything that must survive a reload
  (`counters`, `rateLimitBuckets`) is created outside `buildApp`. The
  collection store must be too.
- **Two processes.** `laqi mcp` and `laqi start` share only the project
  folder. `StateStore` (`packages/core/src/state-store.ts`) is read on every
  request and written under a file lock by both.
- **`PUT /api/state` rebuilds state from two fields.**
  `control-plane-app.ts` builds `next = { scenario, overrides }`; any other
  field in the file is dropped on the next panel flip. A new field in the state
  needs that line fixed or the panel will erase it.
- **`update_endpoint` is a full replacement.** `Project.updateEndpoint` and the
  panel's `PUT /api/endpoints/:id` write whatever definition they are given in
  place of the old one (`updateEndpointInFile`). The MCP tool's input has only
  `description`, `default`, `responses`. Without a fix, either path deletes
  `collection` the first time it touches an endpoint.
- **Existing helpers.** `hasPathParam` (`packages/schema/src/scaffold.ts`) says
  whether a path has a `:param` segment; the scaffold already adds a
  `not-found` response to every `/:id` endpoint. `canonical-json.ts` in core
  gives a stable string for fingerprinting.
- **Docs tests.** `packages/mcp/src/documented-tools.test.ts` compares the
  README's "Control plane API" block to the routes mounted in
  `control-plane-app.ts`. New routes fail it until the README lists them.

## Tasks

Order: 1, 2, 3 (task 3's store is built from the `CollectionPlan` type task 2 defines), then 4, 5, 6, 7, 8. Each is one
implementer's unit.

### Task 1 — Schema: `collection` and `collectionsResetToken`

**Files.** `packages/schema/src/endpoint.ts`, `packages/schema/src/state.ts`,
`packages/schema/src/endpoint.test.ts`, `packages/schema/src/state.test.ts`,
`packages/schema/src/schema-snapshot.test.ts` only if it snapshots these.

**Behaviour.**

- `EndpointSchema` gains `collection: z.string().regex(/^[a-z][a-z0-9-]*$/).optional()`
  (a lower-case name safe to print in a header and a message).
- `StateSchema` gains `collectionsResetToken: z.string().max(64).default('')`;
  `DEFAULT_STATE` includes `''`. An old `state.json` without it parses to `''`.
  A token is a random string (`crypto.randomUUID()`); it is compared for
  equality only, never ordered, so a deleted state file cannot make a reset
  invisible.

**Tests that prove it.**

- `"collection": "todos"` parses and survives `parse`; `""`, `"Todos"`,
  `"to dos"` and `7` are rejected with a message naming `collection`.
- A state file with only `scenario` and `overrides` parses with
  `collectionsResetToken === ''`; a non-string or an over-long token is rejected.
- `EndpointSchema` still rejects an endpoint whose `default` is undeclared
  (existing test, unchanged).

**Acceptance.** `bun run check-types` is clean across the workspace. Two
existing assertions change on purpose, in `packages/schema/src/state.test.ts`
(`StateSchema.parse({})` and `DEFAULT_STATE` now include
`collectionsResetToken: ''`), and every literal typed `LaqiState` gains the
field: `packages/editor/src/App.tsx`, `packages/editor/src/resolve.test.ts`,
`packages/editor/src/test-fixtures.ts`, `packages/server/src/mock-app.test.ts`,
`packages/server/src/control-plane-app.test.ts` (find them with
`bun run check-types`). No other assertion changes.

### Task 2 — Core: plan collections at load time

**Files.** Create `packages/core/src/collections.ts` and
`collections.test.ts`. Edit `packages/core/src/loader.ts` (carry `collection`
onto `LoadedEndpoint`), `packages/core/src/route-table.ts`, `packages/core/src/index.ts`,
and the two places that build the route table: `apps/cli/src/runtime.ts` (the
server) and `packages/core/src/project.ts` (`Project.load`, used by MCP
`list_endpoints`). Both run `planCollections` and report its errors, so an
invalid collection is an error in the panel band, in `GET /api/status` and in
MCP alike, never live in one and dead in another.

**Behaviour.** `planCollections(endpoints)` returns
`{ plans: CollectionPlan[]; errors: LoadError[]; unserved: Set<endpointId> }`.

- Role by method and path (using `hasPathParam` on the last segment):
  `GET /x` list; `POST /x` create; `GET /x/:id` get; `PUT /x/:id` replace;
  `PATCH /x/:id` patch; `DELETE /x/:id` remove. Any other combination with a
  `collection` is an error on that endpoint: `"POST /todos/:id/archive": a collection endpoint must be one of GET /x, POST /x, GET|PUT|PATCH|DELETE /x/:id`.
- Each collection needs exactly one list endpoint: none gives an error on every
  member (`collection "todos" has no GET list endpoint to seed from`); two
  gives an error naming both.
- The seed is the `default` response body of the list endpoint. It must be an
  array of plain objects, each with an `id` that is a number or a non-empty
  string, unique within the array. Otherwise an error naming the index.
- The collection's route paths must agree: every member path starts with the
  list endpoint's path (`/todos`, `/todos/:id`); a mismatch is an error.
- Every error message names the endpoint id it concerns (`"POST /todos": ...`), because task 6 repairs by id.
- Errors carry `file` and `line` like every other `LoadError`; every member of
  an invalid collection is in `unserved` and is removed from the route table,
  the same way duplicate routes are (neither served, error band shows why).
- A `CollectionPlan` is `{ name, seed: unknown[], fingerprint: string, listId, members: Map<endpointId, Role> }`;
  `fingerprint` is a hash of `canonical-json` of the seed.

**Tests that prove it** (`collections.test.ts`, plus one load test in
`loader.test.ts`): a valid three-endpoint group plans correctly; each error
above; two collections in one project do not interfere; a collection whose
list `default` is not the array case (`responses.ok.body` is an object) fails;
the loader test writes a temp project with a broken collection and asserts
the error appears with file and line and the **other** endpoints are still
served.

**Acceptance.** Existing loader and route-table tests pass unmodified.

### Task 3 — Core: `CollectionStore`

**Files.** Create `packages/core/src/collection-store.ts` and
`collection-store.test.ts`; export from `packages/core/src/index.ts`. Pure:
no Hono, no `node:fs`.

**Behaviour.**

- `new CollectionStore(plans, { maxItems = 1000 })` clones each seed.
- `sync(plans)` after a reload: keep a collection's items when its
  `fingerprint` equals the one it was seeded from; re-seed when it differs;
  create new collections; drop undeclared ones.
- `list(name)` returns clones. `get(name, idParam)` matches
  `String(item.id) === idParam`.
- `create(name, input)`: input must be a plain object (else `{ ok: false, reason: 'invalid' }`).
  Strips any client `id`, assigns the next one: numeric `max + 1` when the
  seed ids are numbers or the seed is empty, `crypto.randomUUID()` when they
  are strings; the counter never goes backwards after a delete. At
  `maxItems`, `{ ok: false, reason: 'full' }`.
- `replace(name, idParam, input)` keeps the item's id from the URL;
  `patch` is a shallow merge that cannot change `id`; both give
  `reason: 'not-found'` for a missing id. `remove` returns the removed item.
- `reset(name?)` re-seeds one or all and clears `dirty`. `observeToken(token)`
  resets all when `token` differs from the last one seen, and records it; an
  equal token does nothing. The constructor takes the starting token (the
  state file's value at startup) so a restart does not reset on its first
  request.
- Each collection has a `dirty` flag: set by any successful `create`,
  `replace`, `patch` or `remove`, cleared by `reset` and by a re-seed in
  `sync`.
- `summary()` returns `[{ name, count, seedCount, dirty }]`.

**Tests that prove it** (all in `collection-store.test.ts`): each operation;
ids never reused after delete; string-id seeds get UUIDs; client `id` on
create is ignored; `maxItems` reached; `sync` keeps data on an identical seed
and re-seeds on a changed one; `observeToken('')` never resets; `observeToken('a')` as the first call after construction with `'a'` does not
reset, `observeToken('b')` resets once and `observeToken('b')` again does not,
and going back to `'a'` resets again (a token is compared, not ordered); `dirty`
is set by a write and cleared by a reset; mutating a returned item does not
change the store.

**Acceptance.** 100% of the store's branches are exercised by the tests above
(run with `vitest --coverage` once locally; do not add a coverage gate).

### Task 4 — Server: the live path in `mock-app.ts`

**Files.** `packages/server/src/mock-app.ts`; extend `mock-app.test.ts`; create
`packages/server/src/collections.test.ts` for the scenario-style tests. Add
`collections?: { store: CollectionStore; roleOf: (endpointId: string) => Role | undefined }`
to `MockRuntime` (optional, so every existing test builds an app unchanged).
`public-app.ts` takes `Omit<MockRuntime, 'cors'>`, so it needs no edit.

**Behaviour.** In the endpoint handler, after `resolveResponse` succeeds and
**only if** the endpoint has a collection role **and** `resolution.name ===
endpoint.default`:

1. `store.observeToken(state.collectionsResetToken)` (the state is already read for
   resolution).
2. Run the operation **on receipt**, before any `delay`.
3. Respond with the default response's `status`, `headers` and `delay`, and:
   - list: the items; get: the item; create: the created item; replace and
     patch: the updated item; remove: the removed item, or no body when the
     status is `204`.
   - missing id: the endpoint's `not-found` response if declared (its status,
     headers, body), otherwise `404 { error: 'laqi', message: 'todos: no item with id 999' }`.
   - invalid write body (not a JSON object, malformed JSON, over 64 KiB): the
     endpoint's `validation-error` response if declared, otherwise
     `400 { error: 'laqi', message: 'the body must be a JSON object' }`; over
     the size cap, `413`. The cap is enforced by a bounded read: check
     `Content-Length` first, and read the stream with a counter that stops at 64
     KiB, so an oversized or endless body is never buffered.
   - collection full: `507 { error: 'laqi', message: 'collection "todos" is full (1000 items)' }`.
4. Set `X-Laqi-Collection: todos (4 items)` after the operation, or
   `todos (not found)` / `todos (rejected)`; expose it in the CORS
   `exposeHeaders`, and add it to the public app's allowed headers only if it
   needs request-side use (it does not).
5. The logged status is the real one; `resolvedName`/`resolvedLayer` stay what
   resolution said.

When the resolved response is not the default (any layer), or the endpoint has
no collection, the existing code path runs untouched.

**Tests that prove it** (`collections.test.ts`, building an app with the store):

- seed three, `POST /todos {"title":"x"}` returns `201` with `id: 4`, then
  `GET /todos` lists four, then `GET /todos/4` finds it (the owner's exact
  scenario, as a test);
- `GET /todos/999` is `404` with the declared `not-found` body; the same app
  without a `not-found` response gives the built-in body;
- `PUT` replaces, `PATCH` merges, neither changes the id; `DELETE` removes and
  a following `GET /todos/:id` is `404`;
- `X-Laqi-Response: boom` on `GET /todos` returns the canned 500 and the
  collection is unchanged; the same for a `set_response` override via state;
- `X-Laqi-Response: empty` returns `[]` while `GET /todos` without it still
  lists the items;
- a `POST` with body `[1,2]`, `"text"`, malformed JSON and 70 KiB give
  400, 400, 400 and 413, and the store is unchanged;
- the 1,001st item gets `507`;
- an endpoint **without** `collection` behaves exactly as before (the whole
  existing `mock-app.test.ts` passes unmodified);
- with `delay: 300` on the POST, a `GET` issued 50 ms later already sees the
  new item (mutation on receipt).

**Acceptance.** Existing `mock-app`, `no-route`, `public-app` and
`body-fidelity` tests pass unmodified.

### Task 5 — Server wiring and control plane

**Files.** `apps/cli/src/serve.ts`, `packages/server/src/control-plane-app.ts`,
`packages/server/src/control-plane-app.test.ts`, `apps/cli/src/serve.test.ts`,
`README.md`.

**Behaviour.**

- `serve.ts` creates one `CollectionStore` next to `counters`, built from
  `planCollections` on the first load, with the token read from
  `StateStore.read().collectionsResetToken`. `reload()` calls `store.sync(plans)`
  with the new plans, and passes `collections` to both `createMockApp` calls
  (local and public).
- `planCollections`' `errors` join the load errors the runtime already
  reports, so the panel's error band and `GET /api/status` show them.
- Control plane: `GET /api/collections` returns `store.summary()`;
  `POST /api/collections/reset` with an optional `{ name }` resets one or all
  and returns the new summary. A body that is not an object, or a `name` that
  does not exist, is `400`/`404` in the usual shape. The POST goes through the
  existing cross-origin write guard.
- `PUT /api/state` builds `next` from the stored state (`{ ...stored, scenario, overrides }`),
  so `collectionsResetToken` is preserved instead of dropped.
- `GET /api/collections` and `POST /api/collections/reset` call
  `store.observeToken(getState().collectionsResetToken)` first, so the panel
  never shows pre-reset data after an agent called `reset_state`.
- `observeToken('')` is a no-op: an empty token means "no signal" (the state
  file is missing, or `StateStore.read` fell back to the default because the
  file was invalid). A corrupt file therefore cannot wipe a session. Any
  non-empty token that differs from the last one seen resets.

**Tests that prove it.**

- `serve.test.ts`: start on port 0 with a collection project; POST an item;
  save an unrelated mock file (reload) and `GET` still lists the new item;
  edit the seed array in the file and the collection is re-seeded;
- `control-plane-app.test.ts`: summary shape; reset one and all; unknown name
  is `404`; cross-origin POST is `403`;
- a test that `PUT /api/state` leaves a stored `collectionsResetToken: 'abc'` at
  `'abc'` (read the file back);
- the summary is never stale: write a new token to the state file, call
  `GET /api/collections`, and assert `dirty: false` and the seed counts;
- an invalid or deleted `state.json` reads as token `''` and does **not**
  re-seed (`observeToken('')` is a no-op, described in the server wiring task
  above).
- restart: build a second `startServer` in the same temp project and assert the
  collection is back at its seed.

**Acceptance.** The README "Control plane API" block lists both new routes
(`documented-tools.test.ts` enforces it).

### Task 6 — `Project` and MCP: reset, and not deleting the field

**Files.** `packages/core/src/project.ts` (and `project.test.ts`),
`packages/mcp/src/server.ts`, `packages/mcp/src/tool-descriptions.test.ts`.

**Behaviour.**

- `Project.resetState()` writes `{ scenario: null, overrides: {}, collectionsResetToken: <fresh random token> }`
  and returns `{ cleared }` only (the token is an internal signal and is not
  reported to the agent). `StateStore.write` swallows lock failures, so after
  writing, `resetState` reads the state back and, if the token is not the one
  it wrote, fails with "could not write .laqi/state.json; nothing was reset"
  instead of reporting success. `cleared` keeps its meaning.
- `Project.updateEndpoint(id, definition)` preserves the existing endpoint's
  `collection` when the incoming definition does not carry one. An explicit
  removal is possible through the MCP tool (below) or by editing the file,
  never by accident.
- `Project.scaffoldResponses` passes `collection: existing.collection` into the
  definition it writes. Today it rebuilds the definition from
  `description`, `default` and `responses` only, and `updateEndpointInFile` is a
  full replacement, so without this line `scaffold_responses` would delete the
  field. Every other call of `updateEndpointInFile` in `Project` is checked the
  same way in this task (`grep -n updateEndpointInFile packages/core/src`).
- `Project.createEndpoint` accepts `collection`.
- **An invalid collection stays repairable by id.** Verified against the current
  code: `Project.updateEndpoint`, `deleteEndpoint` and `scaffoldResponses` look
  the endpoint up in `this.load().byId`, which is built from the route table
  (`buildRouteTable` in `route-table.ts`), and task 2 removes the members of an
  invalid collection from that table. Left as written, `update_endpoint(id,
collection: null)` would answer "unknown endpoint" for exactly the endpoints
  it is meant to fix. So `Project.load` also returns a separate `repairById` map built from the
  endpoints **before** the collection removal (`byId` keeps its meaning, so
  `set_response`, `get_state` and `get_response` never act on an unserved
  member). Unserved members are not in `endpoints` or `byId`, but only
  `updateEndpoint`, `deleteEndpoint`, `scaffoldResponses` and `createEndpoint`'s
  existence check read `repairById`, so
  `update_endpoint(id, collection: null)` and `delete_endpoint(id)` reach them
  and the next load clears the error. `createEndpoint`'s "already exists" check
  uses it too, so a member id cannot be recreated by accident. Every
  collection load error names the endpoint id it concerns (task 2), so the
  agent knows which id to pass.
- MCP: `create_endpoint` and `update_endpoint` accept an optional `collection`
  (`string`, or `null` on `update_endpoint` to remove it), described as "opt this
  endpoint in to an in-memory collection; see list_endpoints". `reset_state`'s
  description says it also re-seeds collections in a running server. Each
  description stays at or under 500 characters. `list_endpoints` (`EndpointView`)
  includes `collection` when set. The server `instructions` string gains two
  lines on collections and on the "default response is the live one" rule.
- Panel's `PUT /api/endpoints/:id` goes through `Project.updateEndpoint`, so it
  inherits the preservation. The panel never sends `collection` (task 7).

**Tests that prove it.**

- `project.test.ts`: with a collection that has no list endpoint (one `POST /todos`
  member), `updateEndpoint("POST /todos", { ..., collection: null })` succeeds
  and the next load has no collection error; `deleteEndpoint` on a member of an
  invalid collection also succeeds; the member is absent from `listEndpoints`
  until repaired.
- `project.test.ts`: `resetState` writes a token different from the previous one on every call, and
  fails with that message when the write did not land (hold the state lock in the
  test);
  `updateEndpoint` without `collection` keeps it; with `null` removes it;
  `createEndpoint` writes it to the file; `scaffoldResponses` on a collection
  endpoint keeps `collection` in the file (the test fails on the current code
  if the line above is missing).
- A writer-preservation table test: for each operation that rewrites an
  endpoint (`updateEndpoint` without the field, `scaffoldResponses`, a response
  edit through `updateResponseInFile`, and the panel's `PUT /api/endpoints/:id`),
  start from a file with `"collection": "todos"` and assert the field is still
  there afterwards. A new writer added later must be added to the table.
- The round trip that motivated this task: create an endpoint with
  `collection`, call `update_endpoint` through an in-memory MCP client with no
  `collection`, read the file, and assert the field is still there.
- `tool-descriptions.test.ts`: the three descriptions are within the cap and
  every input field is described.

**Acceptance.** `tools/list` still shows the same tool count as before this
plan (no new tools); `documented-tools.test.ts` passes without count changes.

### Task 7 — Panel

**Files.** `packages/editor/src/types.ts`, `api.ts`, `App.tsx`,
`components/EndpointDetail.tsx`, `components/ScenarioStrip.tsx` and their
`*.test.tsx`.

**Behaviour.**

- The endpoint detail shows a chip `collection: todos · 4 items`, plus "modified" when the collection's `dirty`
  flag is set (from
  `GET /api/collections`, refreshed on the same events the panel already
  refreshes on) and, when the live response is the default, a one-line note:
  "Served from the collection. Other responses are canned."
- "Reset all to default" (`resetAll` in `App.tsx`) additionally calls
  `POST /api/collections/reset` after the state write. The button is drawn
  only when `isDirty(state)` is true (`packages/editor/src/resolve.ts`), which
  looks at the scenario and overrides alone, so after a session that only
  POSTed items it would be hidden. The App shows it when `isDirty(state)` **or**
  any collection in `GET /api/collections` has `dirty: true`; `isDirty` itself
  is left as is.
- No way to author `collection` in the panel in this plan; it is shown, kept
  and removable only by the agent or by hand.

**Tests that prove it.** Component tests for the chip with and without a
collection, and with and without `dirty`; the button is hidden with a clean state and clean collections, shown with a
clean state and one dirty collection, and `resetAll` calls both endpoints (mock the API module as the
existing App tests do); a collection endpoint's detail shows the "canned"
note when `boom` is selected.

**Acceptance.** `bun run test` for `@laqi/editor` passes; the panel renders an
endpoint without a collection exactly as before.

### Task 8 — Docs and the example

**Files.** `apps/site/src/content/docs/docs/mock-files.md` (new "Collections" section
after "Scenarios"), `apps/site/src/content/docs/docs/ai-agents.md` (one
paragraph and the `reset_state` row), `README.md`,
`apps/documentation/src/content/docs/concepts/state-resolution.md` (a short
"Collections" section pointing at ADR-0014, saying what does not change),
`apps/documentation/src/content/docs/decisions/0014-mini-state-collections.md`
(status to Accepted when this plan merges, and the "Implemented by" line).

**Behaviour.** `examples/todo-app` is **not** edited: its list body is wrapped
(`{ "items": [...] }`) and its README says it is deliberately stateless. The
docs show a self-contained example (a `todos` collection with the list, create,
get and delete endpoints and a `not-found` response) written for the page, and
the same JSON is the fixture the tests load. Docs state the rules from ADR-0014
in user language.

**Tests that prove it.** The documented example, extracted to a fixture folder
under `packages/server/test-fixtures/` (or the existing fixtures location),
loads with no errors through `loadMocks`; `bun scripts/site/content-lint.ts apps/site/src` passes; the existing
`documented-tools.test.ts` passes.

**Acceptance.** Following the docs page end to end against that fixture shows
`POST` then `GET` listing the new item, and `reset_state` returning to the seed.

## Verification

1. `bun install`, `bun run check:ci`, `bun run build`, `bun run test`.
2. By hand: run `laqi` in the fixture folder; `curl -X POST localhost:8000/todos -d '{"title":"x"}' -H 'content-type: application/json'`;
   `curl localhost:8000/todos` lists four; `curl localhost:8000/todos/999` is
   404; from an MCP client call `reset_state`; `curl localhost:8000/todos`
   lists three; restart `laqi` after another POST and it lists three.
3. With `--share`, confirm a POST through the tunnel (with the token) appears
   in the local `GET /todos`, and that the 1,001st item is refused.

## Risks

- **The seed is also the file's documentation of the list.** Editing the
  array while data exists re-seeds that collection by design; the plan relies
  on the fingerprint check in task 3, which is the part most worth a second
  reviewer.
- **A field on the endpoint touches three writers.** The preservation work in
  task 6 is the difference between "the feature exists" and "the first time an
  agent edits the endpoint, it disappears".
