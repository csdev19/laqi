---
title: Plan 20 — Proxy unmatched routes to a real API
---

# Plan 20 — Proxy unmatched routes to a real API

**Date:** 2026-12-04
**Status:** Proposed. Nothing in this plan is implemented. It depends on
[ADR-0015](/decisions/0015-proxy-unmatched-routes/) being accepted.
**Scope:** An opt-in upstream (`proxy` in `laqi.config.json` or
`--proxy <url>`). Routes with a mock are answered by laqi; everything else is
forwarded to the upstream. The request log marks proxied requests. `--share`
cannot turn laqi into an open proxy.

## In one minute

**What.** Today a request with no mock gets laqi's `404` and a list of the
routes it does have (`packages/server/src/mock-app.ts`, the catch-all at the
bottom). With a proxy configured, that catch-all forwards the request to a real
API instead and returns its answer. A developer with a half-built backend mocks
the three missing endpoints and keeps the other forty real.

**Why this shape.** The decision, the comparison with Mockoon, WireMock and MSW,
and the security reasoning are in
[ADR-0015](/decisions/0015-proxy-unmatched-routes/). Read its "Decision"
section first; it is the behavioural specification. In short: mocks always win;
the target is fixed at startup so no request can choose a host; the tunnel
cannot be combined with `--public`; the caller's laqi bearer token is never
forwarded; and a proxied request is visible in the log and in a response
header.

**What the work is.**

1. Schema: a validated `proxy` config object.
2. Server: a forwarder (URL building, header hygiene, redirects, timeouts,
   errors) with tests against a stub upstream.
3. Server: the catch-all uses the forwarder, never for `/__laqi`, and CORS stays
   laqi's.
4. Public app: refuses to run a proxy without a token, strips the tunnel's
   `Authorization`, and keeps token and rate limit in front of it.
5. CLI: `--proxy`, startup checks, and the notices.
6. Request log and panel: a `proxied` mark that is not painted as an error.
7. Docs.

### Decisions

| Decision                                                                                                                     | Why                                                                                                           | ADR                                                         |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Mocks first; unmatched requests of any method except `OPTIONS` are forwarded. The panel and `/__laqi/*` are never forwarded. | No priorities to manage; the control plane must not reach an upstream on a non-loopback host                  | Creates [ADR-0015](/decisions/0015-proxy-unmatched-routes/) |
| The target is fixed at startup; the URL is built by string join and re-checked against the target origin                     | A request can never choose the host. This is the line between a proxy and an open proxy                       | ADR-0015                                                    |
| `--share --public` with a proxy is a startup refusal, and the public app refuses to be built that way                        | Without a token anyone with the tunnel URL reaches the real API from this machine                             | ADR-0015, extends [ADR-0007](/decisions/0007-public-url/)   |
| With a token, `Authorization` is not forwarded; `proxy.headers` can add upstream credentials from environment variables      | The caller's `Authorization` is laqi's token, not the upstream's; credentials cannot live in committed config | ADR-0015                                                    |
| `Host` is rewritten to the upstream; hop-by-hop and tunnel headers dropped; `X-Laqi-*` request headers dropped               | Virtual hosting and TLS need the upstream's host; the others are not meant for the upstream                   | ADR-0015                                                    |
| Redirects are not followed; a `Location` at the upstream is rewritten to laqi                                                | Following would hide the hop; leaving it would send the browser to the real API and around laqi               | ADR-0015                                                    |
| CORS is laqi's only; upstream `Access-Control-*` response headers are removed                                                | One policy, the one in `laqi.config.json`; the existing `cors()` already answers preflights                   | Reuses [ADR-0007](/decisions/0007-public-url/) (CORS rule)  |
| Default timeout 30 s, `504` on timeout, `502` on connection failure, never a hang                                            | Same rule as the rest of laqi: every path ends in a response                                                  | ADR-0015                                                    |
| `proxied: true` and `upstream` on the log event; `X-Laqi-Proxied` response header; layers unchanged                          | Traceability, as [ADR-0004](/decisions/0004-state-outside-git/) requires; four layer names stay four          | Reuses ADR-0004                                             |

### Open questions

1. **`Origin` and `Referer` are forwarded unchanged.** Some APIs reject an
   `Origin` they do not know, and a request from `http://localhost:5173` to a
   production API may be refused. Rewriting them to the upstream's own origin
   would fix that and is a small lie. Recommendation: forward unchanged for
   now; add `proxy.rewriteOrigin` when someone hits it.
2. **Cookies are passed through untouched**, including `Domain` and `Secure`.
   A session cookie set by the real API will not stick to `localhost` over
   plain HTTP. Recommendation: document it, do not rewrite.
3. **Credentials through the tunnel.** With `--share`, a token holder can call
   the upstream with the credentials in `proxy.headers`. The plan prints a
   notice and does not refuse. Is a notice enough, or should it need a second
   flag? Recommendation: notice now, refusal if anyone is surprised (the
   reopen condition in the ADR).
4. **An in-flight cap.** The existing rate limit (240 per IP per minute, 1200
   global) bounds the tunnel. There is no cap on concurrent upstream requests.
   Recommendation: do not add one until measured.
5. **A bad `proxy` in `laqi.config.json`** is handled the way the rest of the
   file is: `loadConfig` (`apps/cli/src/index.ts`) parses the merged file and
   flags once, and any invalid field discards the whole result with a notice, so
   laqi starts on defaults: **no** proxy (unmatched routes 404), and also the
   default port, host and `cors`. A valid `--proxy` given next to an unrelated
   config error is lost too. Task 5 changes `loadConfig` to deep-merge the
   `proxy` object and to keep a valid `--proxy` flag when the file is invalid. That is the safe failure, but it can look like the
   proxy "stopped working". A bad `--proxy` flag is a fatal error instead (like
   `--port abc`). Is the asymmetry acceptable? Recommendation: yes.

6. **CORS lists are fixed.** laqi's `cors()` allows and exposes a fixed set of
   headers. A frontend that sends a custom request header (`X-Api-Version`) or
   reads a custom response header from the real API will be blocked by the
   browser even though the upstream allows it, because the upstream's
   `Access-Control-*` headers are removed. Recommendation: document it now; make
   the lists configurable (`cors.allowHeaders`, `cors.exposeHeaders`) when
   someone hits it.

### Out of scope

- Recording proxied responses into mock files. This is the natural follow-up
  (a later plan, with its own ADR: redaction, naming, where the files go).
- Per-prefix upstreams, body rewriting, cookie rewriting, WebSocket and SSE
  proxying, custom CA bundles, upstream behind a corporate proxy.
- The Plan 18 request log. If
  [Plan 18](/plans/2026-12-04-18-request-log-over-mcp/) lands first, task 6
  adds `proxied` and `upstream` to its entry shape; if this plan lands first,
  Plan 18 inherits the two fields.

## Background an implementer needs

- **The catch-all.** `packages/server/src/mock-app.ts` ends with
  `app.all('*', …)`, which emits a `request` event with `endpointId: null` and
  `status: 404` and returns the "no matching route" body. That is the only place
  the proxy attaches. The registered endpoints and the `cors()` middleware are
  mounted before it, so mocks win and preflights are already answered.
- **Order in the public app.** `packages/server/src/public-app.ts` runs, in
  this order: the `/__laqi` 404, the rate limiter, the preflight answer, the
  bearer-token check, and only then `createMockApp`. Anything the proxy does is
  behind the token and the limiter. The proxy must not change that order.
- **Where the control plane is mounted.** `apps/cli/src/serve.ts` mounts the
  panel and `/__laqi` before the mock app, **only when the host is loopback**
  (`isLoopback`). With `--host 0.0.0.0` they are not mounted and `/__laqi/*`
  falls through to the mock app's catch-all, which, with a proxy, would forward
  it upstream. The proxy must refuse the reserved prefix (`RESERVED_PREFIX` in
  `packages/schema/src/endpoint-key.ts`).
- **Config loading.** `loadConfig` in `apps/cli/src/index.ts` merges
  `laqi.config.json` with flag overrides and parses with `ConfigSchema`; an
  invalid result discards the whole file with a notice. Flags are listed in
  `apps/cli/src/cli-surface.ts` (`CLI_ARGS_CONFIG`) and tests compare the
  `USAGE` text to it.
- **Fetch details that bite.** Node's `fetch` decodes compressed bodies but
  leaves `Content-Encoding` and `Content-Length` on the response; passing those
  through double-decodes at the client. Streaming a request body needs
  `duplex: 'half'`. `redirect: 'manual'` returns the 3xx as is.
- **A URL is not a safe join.** `new URL('//evil.example/x', 'https://api.example.com')`
  resolves to `evil.example`. Build the target as `origin + basePath + pathname + search`
  by string concatenation and compare `new URL(result).origin` to the target's.
- **Existing counters.** `serve.ts` calls
  `counters.recordRequest(event.endpointId !== null)`; "unmatched" in the
  goodbye summary is the complement.

## Tasks

Order: 1; then 2; then 3; then 4 (its tests need the forwarding catch-all and the `MockRuntime.proxy` type from task 3); then 5; then 6 and 7. Each is one
implementer's unit.

### Task 1 — Schema: `proxy` in the config

**Files.** `packages/schema/src/config.ts`, `packages/schema/src/config.test.ts`.

**Behaviour.** `ConfigSchema` gains an optional
`proxy: { target, timeoutMs, headers }`:

- `target`: a string that parses as a URL with `http:` or `https:`, **no**
  username or password, no query, no fragment. A trailing slash is trimmed. A
  path prefix (`https://api.example.com/v1`) is allowed and is kept.
- `timeoutMs`: integer 1 to 120000, default 30000.
- `headers`: `Record<string, string>`, default `{}`; names must be valid header
  names and must not be `host`, `content-length` or `transfer-encoding`. A value
  may contain `${NAME}` references, resolved by the CLI at startup (task 5), not
  here.

**Tests that prove it.** Accepts `https://api.example.com`,
`http://localhost:4000/v1`; rejects `ftp://x`, `https://user:pw@x`,
`https://x?a=1`, `https://x#f`, `not a url`, `timeoutMs: 0` and `120001`,
`headers: { Host: 'x' }`; trailing slash trimmed; an old config without `proxy`
parses exactly as before.

**Acceptance.** Existing config tests unchanged; `bun run check-types` clean.

### Task 2 — Server: the forwarder

**Files.** Create `packages/server/src/proxy.ts` and `proxy.test.ts`. No edits
elsewhere in this task.

**Behaviour.** `forward(request: Request, options): Promise<Response>` with
`options = { target: URL, timeoutMs, headers, stripAuthorization, originAllowlist, hostAllowlist }`.

- **URL.** `target.origin + target.pathname.replace(/\/$/, '') + incomingPath + incomingSearch`,
  then assert the parsed origin equals `target.origin`; if not, return a
  `400 { error: 'laqi', message: 'path escapes the upstream' }` and send nothing.
- **Request headers dropped:** `host` (the upstream's is set by `fetch`),
  `accept-encoding` (so the upstream can only choose an encoding `fetch`
  decodes),
  `connection`, `keep-alive`, `proxy-authenticate`, `proxy-authorization`, `te`,
  `trailer`, `transfer-encoding`, `upgrade`, every `x-laqi-*`, `cf-*`,
  `x-forwarded-*`, `forwarded`, `via`, `true-client-ip`; and `authorization`
  when `stripAuthorization` is set. Then `options.headers` are added (they win
  over the caller's), and `X-Laqi-Proxied: 1` is added.
- **Origin guard.** When `originAllowlist` is a list and the request carries an
  `Origin` header that is not in it, answer
  `403 { error: 'laqi', message: 'this origin may not use the proxy' }` without
  a fetch. A request with no `Origin` (curl, a server, a same-origin or
  `no-cors` GET) is not affected by this check. `null` disables the guard.
- **Host guard (DNS rebinding).** When `hostAllowlist` is a list and the
  request's `Host` header is not in it, answer
  `403 { error: 'laqi', message: 'this host name may not use the proxy' }`
  without a fetch. `null` disables it.
- **Loop guard.** A request that already carries `X-Laqi-Proxied` is answered
  `508 { error: 'laqi', message: 'proxy loop detected' }` without a fetch.
- **Fetch.** Same method; body streamed with `duplex: 'half'` for methods that
  have one; `redirect: 'manual'`; signal is
  `AbortSignal.any([AbortSignal.timeout(timeoutMs), request.signal])`.
- **Response.** Status and body streamed through. Drop `content-encoding`,
  `content-length`, `transfer-encoding`, `connection`, and every
  `access-control-*`. If the status is 3xx and `Location` parses as an absolute URL whose origin
  equals the target's origin (a string prefix check would also match
  `https://api.example.com.evil.example`), rewrite it to the incoming request's origin plus the rest of
  the path (removing the target's base path). Add `X-Laqi-Proxied: <target host>`.
- **Errors.** Timeout: `504 { error: 'laqi', message: 'the upstream did not answer within 30000 ms', upstream: '<host>' }`.
  Refused, DNS failure, TLS failure or reset: `502 { error: 'laqi', message: 'could not reach the upstream: <code>', upstream: '<host>' }`
  where `<code>` is the error's `cause.code` when present. A client that
  disconnects is not an error response (nothing to send).

**Tests that prove it** (stub upstream: a `node:http` server on port 0 started
in `beforeAll`; it records the request it received):

- GET with a query string reaches the stub with the same path and query; POST
  with a JSON body arrives byte-identical (assert on the stub's received body);
- target with a base path (`/v1`) prefixes correctly;
- `//evil.example/x`, `/..%2f..%2f`, and `/@evil.example` never reach any host
  but the stub (assert the stub got a request, or the forwarder returned `400`);
- the stub sees `Host` equal to its own `127.0.0.1:<port>`, no `X-Laqi-Response`,
  no `CF-Connecting-IP`, no `X-Forwarded-For`, and `X-Laqi-Proxied: 1`;
- with `stripAuthorization`, the stub sees no `Authorization`; without it, it
  does; a configured `headers` value overrides the caller's;
- a gzip-compressed stub response arrives decoded, with no `content-encoding`
  or stale `content-length`, and the body parses;
- a `302` with `Location: http://127.0.0.1:<stubport>/next` is returned as
  `302` with `Location` on the incoming origin, not followed; a relative `Location` is left as is, and
  `Location: http://127.0.0.1:<stubport>.evil.example/x` is not rewritten;
- stub sleeps past `timeoutMs: 100` gives `504` within 300 ms; a closed port
  gives `502` naming `ECONNREFUSED`;
- a request already carrying `X-Laqi-Proxied` gives `508` and the stub is never
  called;
- with `hostAllowlist: ['localhost:8000']`, a request with `Host: evil.example`
  gives `403` and the stub is never called; `localhost:8000` is forwarded;
- the stub receives no `Accept-Encoding` from the caller, and a stub that
  answers `gzip` anyway still arrives decoded;
- with `originAllowlist: ['http://localhost:5173']`, a request with
  `Origin: https://evil.example` gives `403` and the stub is never called; one
  with the allowed origin, and one with no `Origin`, are forwarded;
- the stub's `Access-Control-Allow-Origin` is absent from the result.

**Acceptance.** The module imports nothing from `hono`; it works on a plain
`Request`. All of the above pass.

### Task 3 — Server: use the forwarder in the catch-all

**Files.** `packages/server/src/mock-app.ts`, `mock-app.test.ts`,
`packages/server/src/no-route.test.ts`; create
`packages/server/src/proxy-app.test.ts`. Edit `packages/core/src/events.ts`
(additive).

**Behaviour.**

- `MockRuntime` gains `proxy?: { target: URL; timeoutMs: number; headers: Record<string,string>; stripAuthorization?: boolean; originAllowlist?: string[] | null; hostAllowlist?: string[] | null }`.
- In `app.all('*')`: if the path is `RESERVED_PREFIX` or starts with
  `RESERVED_PREFIX + '/'`, behave as today (404 body) even with a proxy. If
  `runtime.proxy` is set, forward with task 2, and emit a `request` event with
  `endpointId: null`, `proxied: true`, `upstream: '<host>'`, the response's real
  `status` and the measured `ms`. Otherwise behave exactly as today.
- `OPTIONS` is never forwarded: the `cors()` middleware answers every unmocked
  `OPTIONS` before the catch-all, preflight or not. This is intended and
  documented (task 7), not a gap to close here.
- `LaqiEvent`'s `request` variant gains `proxied?: true` and `upstream?: string`.
- The `cors()` middleware stays where it is. Add `X-Laqi-Proxied` to its
  `exposeHeaders`.

**Tests that prove it** (`proxy-app.test.ts`, with the stub upstream):

- a mocked route is answered by laqi and the stub receives nothing;
- an unmocked route is answered by the stub; the response carries
  `X-Laqi-Proxied` and **exactly one** `Access-Control-Allow-Origin`, equal to
  laqi's configured CORS value (even when the stub sends its own);
- `GET /users` mocked, `POST /users` not: the POST is forwarded;
- a preflight `OPTIONS` to an unmocked route is answered by laqi (`204`) and
  the stub receives nothing; so is a plain `OPTIONS` with no
  `Access-Control-Request-Method` (documented behaviour);
- `/__laqi/api/state` and `/__laqi` with a proxy configured return the local
  404 and the stub receives nothing;
- `X-Laqi-Response: boom` on a mocked route is applied by laqi; on an unmocked
  route it is not forwarded (stub did not see it);
- the emitted event for a proxied request has `endpointId: null`, `proxied: true`,
  `upstream`, the stub's status, and `ms >= 0`;
- no `proxy` configured: every existing `no-route.test.ts` assertion passes
  unmodified.

**Acceptance.** All pre-existing server tests pass without edits.

### Task 4 — Public app: no open proxy

**Files.** `packages/server/src/public-app.ts`, `public-app.test.ts`.

**Behaviour.**

- `createPublicApp` throws if `runtime.token === null` and `runtime.mock.proxy`
  is set, with a message that names `--share --public` (defense in depth behind
  the CLI check in task 5).
- When `runtime.mock.proxy` is set, it passes `proxy: { ...runtime.mock.proxy, stripAuthorization: runtime.token !== null, originAllowlist: null, hostAllowlist: null }`
  to `createMockApp`; when it is not set, it passes no `proxy` at all (a spread
  of `undefined` would otherwise build a proxy object and turn the feature on).
- Nothing else changes; the order (reserved prefix, rate limit, preflight,
  token, mock app) is untouched.

**Tests that prove it** (with the stub upstream):

- an unmatched request **without** the token gets `401` and the stub receives
  nothing;
- the same with a wrong token;
- with the right token, an unmatched request is forwarded and the stub sees no
  `Authorization` header (the laqi token) but does see a configured
  `proxy.headers` value;
- with `rateLimit: { max: 2, … }`, the third unmatched request in the window is
  `429` and the stub received exactly two;
- `createPublicApp({ token: null, mock: { proxy } })` throws;
- `/__laqi/anything` is `404` through the public app with a proxy and a valid
  token;
- an `Origin` not in the allowed list gets no `Access-Control-Allow-Origin` on a
  proxied response.

**Acceptance.** All pre-existing `public-app.test.ts` assertions unchanged.

### Task 5 — CLI: `--proxy`, checks and notices

**Files.** `apps/cli/src/cli-surface.ts`, `apps/cli/src/index.ts`,
`apps/cli/src/serve.ts`, `apps/cli/src/index.test.ts`,
`apps/cli/src/serve.test.ts`, `apps/cli/src/output.test.ts` if it covers
`USAGE`.

**Behaviour.**

- `--proxy <url>` is added to `CLI_ARGS_CONFIG` and to `USAGE`
  ("forward routes with no mock to this URL. Mocks always win"). It replaces
  only `proxy.target`: `timeoutMs` and `headers` from the file are kept (deep
  merge), and `--proxy` with no `proxy` block in the file uses the defaults. An invalid URL is a fatal error with exit code
  5 and "nothing was started", the same shape as `--port abc`.
- `proxy.headers` values have `${NAME}` references replaced from `process.env`
  at startup. A reference to an unset variable is a fatal error naming the
  variable.
- `loadConfig` deep-merges `proxy` (the `--proxy` flag replaces only `target`) and,
  when the file fails validation, still applies a valid `--proxy` flag to the
  defaults. Tests: file `proxy.timeoutMs: 5000` plus `--proxy x` keeps 5000; an
  invalid `cors` in the file plus `--proxy https://x` starts with the proxy and
  the notice.
- Credential rules for the local listener, applied only when `proxy.headers` is
  non-empty: refuse to start if `host` is not a loopback address (the existing
  `isLoopback` in `serve.ts`) or if `cors` is `"*"` (remedy: list the frontend's origins
  in `cors`); and pass `originAllowlist: cors` and `hostAllowlist` (`localhost:<port>`,
  `127.0.0.1:<port>`, `[::1]:<port>` and the configured `host:<port>`) to the
  local app. Without
  `proxy.headers`, a non-loopback `host` with a proxy only prints a notice that
  anyone on the network can reach the upstream through this machine. The
  public app (`--share`) passes `originAllowlist: null` and
  `hostAllowlist: null` (its `Host` is the tunnel's name); it has the token.
- Startup refusals, each fatal with a remedy line: `--share --public` with a
  proxy ("sharing without a token would let anyone use your upstream"); a
  target whose host is `localhost`, `127.0.0.1`, `::1` or `0.0.0.0` and whose
  port equals the local port or the share port (laqi proxying to itself).
- `serve.ts` passes `proxy` to `createMockApp` (local) and to the public app's
  mock runtime. The local app uses `stripAuthorization: false`.
- Notices: the startup screen gains a `proxy` row (`→ api.example.com · 30 s timeout`).
  With `--share` and a proxy, `reportShare` adds a notice: "anyone with the
  token can reach <host> through this machine", and, if `proxy.headers`
  includes `authorization`, that these requests carry your configured
  credentials.

**Tests that prove it.**

- `index.test.ts`: `--proxy not-a-url` exits 5 and starts nothing;
  `--share --public --proxy https://x` exits 5; a config with `proxy.headers`
  and the default `cors: "*"` exits 5 with the remedy; the same with
  `--host 0.0.0.0`; `--proxy` over a file `proxy` keeps its `timeoutMs` and
  `headers`; `--proxy http://127.0.0.1:8000`
  with the default port exits 5; the `USAGE` text lists `--proxy` and the
  existing flag-vs-USAGE test passes;
- `serve.test.ts`: start a server on port 0 with a stub upstream and a mocked
  route: the mocked route is laqi's, an unmocked route is the stub's; with
  `share` and a token, the same through the public listener and the stub sees no
  laqi token;
- an unset `${NAME}` in `proxy.headers` is fatal and names `NAME`;
- a `laqi.config.json` with an invalid `proxy` starts laqi with no proxy and the
  existing "invalid config" notice.

**Acceptance.** `laqi --help` documents `--proxy`; every refusal above leaves
no process or port open.

### Task 6 — Log, counters and panel

**Files.** `apps/cli/src/serve.ts` (counters), `packages/editor/src/types.ts`,
`log.ts`, `components/RequestLog.tsx`, `styles.css` and their tests.

**Behaviour.**

- `recordRequest` counts a proxied request as matched for the "unmatched"
  counter (`endpointId !== null || proxied === true`); the goodbye summary's
  "unmatched" therefore means "answered 404".
- `LogEntry` gains `proxied` and `upstream`. A proxied row uses a neutral
  style (not `is-no-route`), shows the path as non-clickable (there is no
  endpoint to open), and its resolved column reads `proxied → api.example.com`
  (`resolvedText` in `log.ts`). Status colouring is unchanged (a proxied 500 is
  still red).
- If Plan 18 has landed, its `RequestLogEntry` carries the same two fields.

**Tests that prove it.** `log.test.ts`: a proxied event maps to an entry with
`proxied` and the resolved text; `RequestLog` component test: a proxied row has
no `is-no-route` class, a no-route row still does; `serve.test.ts`: the
counters after one mocked, one proxied and one 404 request are 3 requests and 1
unmatched.

**Acceptance.** Existing editor tests unchanged.

### Task 7 — Docs

**Files.** `apps/site/src/content/docs/docs/mock-files.md` or a new
`docs/proxy.md` (a short page: the one-minute example, the precedence rule,
what is changed on the way, what is not, that `OPTIONS` is always answered by
laqi, the credential rules for the local listener, and the sharing rules), `README.md`
(flags and config), `apps/documentation/src/content/docs/decisions/0015-proxy-unmatched-routes.md`
(status to Accepted at merge), and
`apps/documentation/src/content/docs/decisions/0007-public-url.md` is **not**
edited (accepted ADRs are not rewritten; ADR-0015 records the addition).

**Tests that prove it.** `bun scripts/site/content-lint.ts apps/site/src`
passes; the docs-vs-code tests in `packages/mcp/src/documented-tools.test.ts`
pass unchanged (this plan adds no tools or control plane routes).

**Acceptance.** A reader of the new page can run the example against a public
test API and see one mocked and one proxied route.

## Verification

1. `bun install`, `bun run check:ci`, `bun run build`, `bun run test`.
2. By hand, once: `laqi --proxy https://jsonplaceholder.typicode.com` in
   `examples/todo-app`; `curl localhost:8000/todos` is laqi's;
   `curl localhost:8000/posts/1` is the real API's with `X-Laqi-Proxied` set;
   the panel shows the second row neutral, not red.
3. By hand, once: `laqi --share --public --proxy https://jsonplaceholder.typicode.com`
   refuses to start. `laqi --share --proxy …` starts, prints the notice, and a
   request through the tunnel without the token is `401`.

## Risks

- **This is the first outbound traffic laqi makes.** Egress is bounded by a
  fixed target, but the target is whatever the user typed. The notices and the
  refusal are the guard rails; nothing else is.
- **Header hygiene is a list.** A header nobody thought of will be forwarded.
  The list in task 2 is the one review should read line by line.
- **The stub upstream in tests is real HTTP.** Tests bind a port on loopback.
  They use port 0 and close in `afterAll`; do not hard-code ports.
