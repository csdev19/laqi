---
title: ADR-0014 — A mock endpoint group can opt in to a small, resettable collection
---

# ADR-0014 — A mock endpoint group can opt in to a small, resettable collection

**Status:** Proposed
**Date:** 2026-12-04
**Implemented by:** [Plan 19](/plans/2026-12-04-19-mini-state-collections/); not yet implemented.

## Context

Every laqi mock is static. `POST /todos` answers `201` with a canned body, and
the next `GET /todos` still lists the same three items. `GET /todos/999` returns
whatever the `default` response holds, which is item 1. A frontend that adds a
todo and then re-fetches the list sees the item vanish, and a frontend that
opens a deleted item sees it still there. The developer's workaround today is
`set_response` between steps, which is a person simulating a database by hand.

The owner wants a small state: a few lists that behave like a table, can be
reset, and stay declarative.

Three existing decisions constrain the answer:

- [ADR-0003](/decisions/0003-declarative-json/) says mocks are data, not
  code, with TypeScript only as an escape hatch for "the small percentage of
  cases that need real logic".
- [ADR-0004](/decisions/0004-state-outside-git/) says the definition is
  committed and active state is not tracked, and rejected in-memory-only state
  for _which response is active_.
- [The three writers](/concepts/three-writers/) require that whatever the file
  contains can be rewritten by the panel and by an agent without loss.

## Decision

**An endpoint opts in to a named collection with one field, `collection`.** The
behaviour is fixed by laqi and inferred from the method and the path shape. No
code, no expressions.

```json
{
  "GET /todos": {
    "collection": "todos",
    "default": "ok",
    "responses": {
      "ok": {
        "status": 200,
        "body": [{ "id": 1, "title": "Buy milk", "done": false }]
      },
      "empty": { "status": 200, "body": [] },
      "boom": { "status": 500, "body": { "code": "INTERNAL" } }
    }
  },
  "POST /todos": {
    "collection": "todos",
    "default": "created",
    "responses": { "created": { "status": 201 } }
  },
  "GET /todos/:id": {
    "collection": "todos",
    "default": "ok",
    "responses": {
      "ok": { "status": 200 },
      "not-found": { "status": 404, "body": { "message": "No such todo" } }
    }
  }
}
```

The rules, in full:

1. **Seed.** The collection's initial items are the array in the `default`
   response body of its one `GET /collection` endpoint. A collection needs
   exactly one such endpoint.
2. **Operations**, by method and path shape: `GET /x` lists; `POST /x` appends
   and assigns an `id`; `GET /x/:id` finds; `PUT /x/:id` replaces; `PATCH /x/:id`
   merges fields; `DELETE /x/:id` removes. No other shape may carry
   `collection`; it is a load error.
3. **Live and canned.** An endpoint behaves as the collection only when the
   response resolved for the request is its `default` one. Every other named
   response is canned, exactly as today. So `boom` and `empty` keep working for
   error and empty-state testing, through `set_response`, scenarios and the
   `X-Laqi-Response` header, and the collection is untouched by them.
4. **Misses and bad input.** A missing id serves the endpoint's `not-found`
   response when it declares one (`scaffold_responses` can add it to an
   `/:id` endpoint, but it is an explicit action, not automatic), otherwise a
   built-in 404. A non-object body on a write
   serves `validation-error` when declared, otherwise a built-in 400.
5. **Where the data lives.** In the server's memory, never on disk. It is
   re-seeded when the process restarts, when `reset_state` is called, and when
   the panel's "Reset all to default" is pressed (the panel shows that button
   whenever a collection has changed, not only when the scenario or overrides
   have). Saving a mock file does not
   reset it, unless the seed itself changed.
6. **Traceability.** Every collection response carries
   `X-Laqi-Collection: todos (4 items)`, or `todos (not found)`. The four
   resolution layers and `X-Laqi-Resolved` do not change.
7. **Relation to ADR-0004.** This decision amends
   [ADR-0004](/decisions/0004-state-outside-git/)'s rejection of in-memory
   state for collections only. The amendment takes effect when this ADR is
   Accepted; until then ADR-0004 stands unchanged. ADR-0004 carries a status
   note saying so.

## Why

**The seed is the default response because that is where the human already
puts "what the list looks like".** Nothing new to learn: the file you have is
the seed. The three writers keep working because the only new thing on disk is
one string.

**Live equals the default response so that the existing failure-testing
machinery keeps its meaning.** The most common reason to use laqi is to force
the 500 and the empty list. If collection mode replaced every response, those
would need a second mechanism. Treating the default as the "live" one reuses
the layers [state resolution](/concepts/state-resolution/) already defines.

**Memory, not `.laqi/`, because this is not the kind of state ADR-0004 was
protecting.** ADR-0004 persists which response is active because a person
_chose_ it, and losing a demo setup of eight endpoints on Ctrl-C was real
work lost. Collection data is _produced by traffic_: a test run that POSTed
forty todos. Persisting it makes the next session start from junk, makes
`GET /todos` return an unexplained fourteen items (cost 4 of ADR-0004 again),
and writes whatever the frontend sent into the project folder. Starting from
the seed on restart is the behaviour a developer expects from a mock. Mockoon
chose the same (see below).

**Reset reaches the server through `.laqi/state.json`, not through a new
transport.** `reset_state` runs in the MCP process and the data lives in the
server process. The MCP tool already writes the shared state file and the
server already reads it on every request. A random `collectionsResetToken`
in that file is the whole signal: `reset_state` writes a fresh one, and the
server re-seeds when the token differs from the one it last saw (it takes the
file's value at startup, so a restart does not reset twice). A token rather
than a counter, because a counter fails silently if the state file is deleted
and the count starts again from a number the server has already seen. This
works while the server runs, is a no-op while it is stopped, and needs no port
discovery.

## How this compares

- **json-server**
  ([README](https://github.com/typicode/json-server)). A top-level array in
  `db.json` becomes `GET/POST /posts` and `GET/PUT/PATCH/DELETE /posts/:id`;
  `id` is a string generated when missing. It also ships filtering, sorting,
  pagination, `_embed` relations and `_dependent` deletes. The page I read does
  not describe a reset mechanism. laqi takes the "an array is a table" idea and
  deliberately none of the query language.
- **Mockoon CRUD routes**
  ([docs](https://mockoon.com/docs/latest/api-endpoints/crud-routes/)). A CRUD
  route is linked to a data bucket and generates `GET/POST/PUT/PATCH/DELETE` on
  `/path` and `GET/PUT/PATCH/DELETE` on `/path/:id`; the id key defaults to
  `id` and is configurable. Bucket state is kept in memory while the server
  runs, is not written to the data file, and is reset by restarting
  ([data buckets](https://mockoon.com/docs/latest/data-buckets/overview/)); an
  [admin API](https://mockoon.com/docs/latest/admin-api/data-buckets) can purge
  buckets without a restart. A hand-written route placed above a CRUD route
  overrides it. laqi's choices on memory and reset match; the difference is
  that Mockoon models the bucket as a separate object linked from routes, and
  laqi makes it one word on endpoints that already exist.
- **WireMock**
  ([stateful behaviour](https://wiremock.org/docs/stateful-behaviour/)) offers
  scenario state machines, not collections. Not comparable here.

## Does this contradict ADR-0003 and ADR-0004?

**ADR-0003: no.** The collection is declared as data, the behaviour is fixed
and built in, and no code is loaded. It removes pressure on the escape hatch:
stateful CRUD is the most likely reason someone would otherwise write a
TypeScript handler. ADR-0003 has no "what would reopen this" section, and
the closest thing, the escape hatch for "real logic", is not triggered:
nothing here needs a user-supplied function. If the opt-in grows expressions
(filters, computed fields), that is the line where it would start to
contradict ADR-0003, and it is a non-goal below.

**ADR-0004: no on the decision, yes on one sentence of its alternatives.**
The decision stands: the definition is committed, and the new state is not.
ADR-0004 also rejected "in-memory only, without persisting" as "strictly worse
than the separate file". That rejection was about the active-response state
and its reasoning (a person's setup lost on Ctrl-C) does not apply to data
produced by traffic. This ADR departs from the letter of that sentence
for a different kind of state, and says so here instead of in a footnote.
ADR-0004 gives one reopen condition, in prose: the state-in-the-mock choice
"would be the right decision if laqi were for one dev, on one machine, with
no shared URL, no editor and no AI". That condition is **not met** (laqi has
all three), and this ADR does not move any state into the mock file.

A real cost of ADR-0004 does come back, and is named below: the collection is
one dataset per server, so it is shared by everyone on the same URL.

## Alternatives considered

**Persist the collection to `.laqi/collections.json`.** Survives restarts, so
a demo keeps its data. Rejected for the reasons in "Why": junk state, secrets
on disk, and a worse reset story (a file two processes write). Reopens if
people ask to keep data across restarts for demos; the cheap answer then is an
explicit "snapshot" command, not making persistence the default.

**A separate `collections` block or `laqi/collections.json` with its own seed
data, like Mockoon's buckets.** More flexible (several endpoints, shared data,
seeds independent of any response). Rejected: a second place to keep what
`GET /todos` already says, and a new file kind for the editor and agent to
learn. Reopens if one collection needs a seed that no single endpoint's
default response can hold (a wrapped list, see below).

**Implement it as TypeScript handlers under the ADR-0003 escape hatch.** Works
today with no laqi change. Rejected as the answer to the common case: it
trades away the panel, the agent and validation for something every project
rewrites, which is the situation ADR-0003 exists to prevent.

**Make every response of an opted-in endpoint live.** Simpler to explain.
Rejected: it would remove the 500 and the empty list from endpoints that most
need them.

**Per-session datasets now** (a `X-Laqi-Session` header giving each caller a
private copy). Solves the shared-dataset cost. Rejected for this version
because it is a second concept and nobody has yet asked for it; the store is
specified so a session key can be added without changing the file format.

**Query filtering, sorting, pagination, relations.** json-server has them.
Rejected, see non-goals.

## Consequences

**In favour:**

- Add-then-list, delete-then-open and not-found behave like a backend with
  one field of configuration per endpoint.
- Failure testing is unchanged: every canned response still works.
- The file format gains one optional string. The panel and agents round-trip
  it with no new concept in the file.
- Reset is one existing tool and one existing button.

**Against:**

- **One dataset per server.** With `--share`, the designer's POST appears in
  your list. ADR-0004's third and fourth reasons (a shared URL, parallel
  tests) are partly lost _for opted-in collections only_. The mitigation
  today is the canned response through `X-Laqi-Response`; the real fix is the
  session header above.
- **The default response of a write endpoint stops being the body that is
  served** while it is live. A `POST` default body of `{ "id": 4 }` is ignored
  in favour of the created item. The panel must show that the endpoint is
  live.
- **Growth.** A public URL that accepts POSTs can fill memory. The store caps
  each collection at 1,000 items and each body at 64 KiB.
- **A new load-error class** (collections with no list endpoint, a seed that
  is not an array of objects with ids, a member with an unsupported shape).
  Members of an invalid collection are not served, like a duplicate route, and
  the error band names the cause.
- **The repository's own example cannot opt in as it stands.**
  `examples/todo-app` answers `GET /todos` with a wrapped body
  (`{ "items": [...] }`), which is not a valid seed, and its README explains
  that it is deliberately stateless. It is left alone; this is the first
  evidence for the wrapped-body reopen condition below.
- **ADR-0004 is amended, not honoured to the letter.** It rejected in-memory
  state; this ADR accepts it for collections. The amendment is proposed here
  and becomes effective only when this ADR is Accepted (see the note on
  [ADR-0004](/decisions/0004-state-outside-git/)).
- **Not what a real backend does in every detail.** Ids are assigned and
  never reused, `PATCH` is a shallow merge, there is no validation beyond
  "is a JSON object". Good enough to drive a UI, not a contract test.

## Non-goals

- A query language: filtering, sorting, pagination, `?q=`.
- Relations and cascading deletes.
- Persistence across machines or across restarts. Sharing a dataset is what
  committing the seed is for.
- Wrapped list bodies (`{ "data": [...], "total": 3 }`). The seed and the
  list response are a top-level array.
- A custom id key. `id` only.
- Per-session datasets (see alternatives).

## What would reopen this

ADR-0004's own reopen condition (the state-in-the-mock choice is right only for
one dev, one machine, no shared URL, no editor and no AI) is **not met**: laqi
has all three, so this ADR does not move any state into the mock file and does
not reopen that decision. It only adds a separate kind of state, held in memory.

This ADR itself reopens on any one of:

1. A user runs parallel tests, or shares a URL, against opted-in collections
   and hits the shared-dataset cost. Then add the session header.
2. People ask to keep collection data across restarts. Then add an explicit
   snapshot and restore, not default persistence.
3. Two reports of wrapped list bodies or a non-`id` key. Then extend the field
   from a string to an object, which the loader can accept alongside the string.
4. Anyone asks for filtering or relations. That is a new decision, and
   [ADR-0003](/decisions/0003-declarative-json/)'s escape hatch is the first
   answer to weigh against it.
