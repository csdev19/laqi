---
title: ADR-0015 — Unmatched routes can be proxied to a real API, opt-in
---

# ADR-0015 — Unmatched routes can be proxied to a real API, opt-in

**Status:** Proposed
**Date:** 2026-12-04
**Implemented by:** [Plan 20](/plans/2026-12-04-20-proxy-unmatched-routes/); not yet implemented.

## Context

A route laqi has no mock for answers `404` with a list of the routes it does
have (`packages/server/src/mock-app.ts`, the catch-all at the bottom). That is
right while the whole backend is missing. It is wrong for the common middle
state: the real API exists and works for forty endpoints, and the frontend
developer wants to mock the three that are not built, or the two error cases
the real API cannot be made to produce. Today the only way to do that is to
mock all forty-three, or to teach the frontend toolchain to send some paths
to laqi and the rest elsewhere.

The owner wants laqi to answer what it has mocked and let everything else
through to a real server, without changing how mocks are written.

[ADR-0007](/decisions/0007-public-url/) is the constraint. With `--share`,
laqi is reachable from the internet, and ephemeral tunnel URLs are scanned by
bots. A server that forwards "anything it does not recognise" to another host is
exactly what an open proxy is.

## Decision

**laqi gets an opt-in upstream. Requests that match a mock are answered by laqi
exactly as today; requests that match nothing are forwarded to the upstream and
its answer is returned.** It is off unless configured.

1. **Configuration.** `proxy` in `laqi.config.json` (`{ "target": "https://api.example.com", "timeoutMs": 30000 }`)
   or `--proxy <url>` on the command line, which replaces only the target. The
   target is fixed at startup. A request can never choose the host it is
   forwarded to. `proxy.headers` adds fixed request headers (an upstream
   credential) and may take values from environment variables, never from the
   committed file.
2. **Precedence.** Mocks first, always. `GET /users` mocked and `POST /users`
   not: the POST is forwarded. `OPTIONS` is the exception: laqi's CORS layer
   answers every unmocked `OPTIONS` itself, preflight or not, so a real
   `OPTIONS` call meant for the upstream is not forwarded. The panel, the
   control plane and `/__laqi/*` are never forwarded. `X-Laqi-Response` and `X-Laqi-Scenario` are for laqi and
   are not sent upstream.
3. **What laqi changes on the way.** The `Host` header becomes the upstream's,
   and the caller's `Accept-Encoding` is dropped so the upstream cannot choose
   an encoding the forwarder does not decode. Hop-by-hop headers and tunnel-added headers (`cf-*`, `x-forwarded-*`,
   `forwarded`) are dropped. Redirects are not followed, and a `Location` that
   points at the upstream is rewritten to point at laqi, so the browser keeps
   talking to laqi.
4. **CORS stays laqi's.** A preflight to an unmocked route is answered by laqi's
   own CORS rules, and the upstream's `Access-Control-*` response headers are
   removed, so there is one policy, the one in `laqi.config.json`.
5. **Failure is explicit.** An upstream that does not answer in `timeoutMs` is
   `504`; one that cannot be reached is `502`; both with a body naming the
   upstream. Never a hang.
6. **Visibility.** A proxied request is logged with `proxied: true` and the
   upstream host, and the response carries `X-Laqi-Proxied: <host>`. The four
   resolution layers are not touched. The panel shows these rows in a neutral
   colour, not the red of a missing route.
7. **Sharing.** The proxy sits behind everything ADR-0007 already puts in
   front of the mock app. In addition: `--share --public` together with a proxy
   is refused at startup, and a bearer token holder's `Authorization` header is
   not forwarded upstream.
8. **The local listener has no token, so credentials get extra rules.** The
   local port has no bearer token, defaults to `cors: "*"`, and `--host
0.0.0.0` binds it to the LAN. With `proxy.headers` set, laqi refuses to
   start if the host is not loopback, or if `cors` is `*`, and answers `403` to
   a forwarded request that carries an `Origin` not in the `cors` allowlist (a
   request with no `Origin`, such as curl or a native app, passes this check) or
   whose
   `Host` is not a loopback name or the configured host and port (the second
   check stops DNS rebinding, where a hostile page reaches `127.0.0.1` under
   its own name). Without
   `proxy.headers` laqi adds no credential, and a non-loopback host only prints
   a notice that anyone on the network can reach the upstream through this
   machine.

## Why

**Mocks first, proxy for the rest is the whole value.** It makes laqi usable
the day the backend is half done, and it keeps the property that made laqi good
in the first place: a mock is a file you can read.

**A fixed target is what keeps this from being an open proxy.** The visitor
controls the path and nothing else. The URL is built by joining the target's
origin, its base path (a target of `https://api.example.com/v1` keeps `/v1`) and
the request path as a string, and then checked to still have the
target's origin, so `//evil.example/x` and `@evil.example` tricks stay on the
configured host.

**`--share --public` plus a proxy is refused outright, not warned about.**
Without a token, anyone who finds the tunnel URL can send requests to your real
API from your network, with whatever credentials you configured. Every other
_tunnel_ combination has a token in front of it
([ADR-0007](/decisions/0007-public-url/), rule 1). The refusal costs one
rarely wanted combination.

**The local listener is the other way in, and it is guarded where it matters.**
A web page open in the developer's browser can send a request to
`http://localhost:8000` without any preflight if it is a "simple" `POST`. With
an injected credential, that would be a forged request to the real API signed
with the developer's token, which is the same attack the control plane's
cross-origin write guard exists to stop. So credentials require an origin
allowlist and a loopback host, and requests from other origins are refused.
Two gaps remain and are accepted. Browsers send no `Origin` on a cross-origin
`no-cors` `GET` (an image or script tag), so such a request is forwarded with
the credential; the page cannot read the answer, and a `GET` that changes
state is the upstream's bug. The credential-free case is left open on purpose:
laqi then forwards what the caller could send directly.

**The shared tunnel's `Authorization` is not forwarded.** When a token is
required, the caller's `Authorization: Bearer <laqi token>` is laqi's credential.
Forwarding it would hand the tunnel token to the real API's logs.

## How this compares

- **Mockoon proxy mode**
  ([docs](https://mockoon.com/docs/latest/server-configuration/proxy-mode/)):
  routes defined in Mockoon are served locally, "any other request not matching
  any route path will be forwarded to the server URL you entered". It can add
  request and response headers, strips a configurable API prefix, and
  decompresses compressed responses. The page does not cover timeouts or the
  `Host` header. laqi's rule is the same; the differences are the explicit
  timeout and the sharing rules.
- **WireMock proxying**
  ([docs](https://wiremock.org/docs/proxying/)): the pattern is a low-priority
  catch-all stub with `proxyBaseUrl` plus higher-priority stubs for what is
  mocked, and a prefix can be removed. Its
  [record and playback](https://wiremock.org/docs/record-playback/) turns
  proxied traffic into stubs. laqi has the same precedence by construction (no
  priorities to manage) and no recording, see non-goals.
- **MSW** ([`passthrough()`](https://v1.mswjs.io/docs/api/request/passthrough),
  and the `bypass` strategy for unhandled requests, whose current documentation
  is under [`setupServer().listen()`](https://mswjs.io/docs/api/setup-server/listen)):
  MSW runs inside the app, intercepts only what handlers describe, and
  everything else is performed as it would have been. That is the same idea one
  layer lower, and it never needs a proxy, a host rewrite or CORS handling,
  because the request never leaves the browser's own path. It also means MSW
  cannot serve a mock to a phone or to a teammate, which is what laqi is for.

## Alternatives considered

**Let the frontend's dev server proxy.** Vite, webpack and Next each have a
proxy table, and routing `/api/orders` to laqi and the rest to the real API
works with no laqi change. Rejected as the answer: it moves the routing into
every toolchain's config, it does not help a phone or a teammate using the
`--share` URL, and when a route gets mocked or unmocked the developer edits
two systems. Not expected to reopen: it remains a fine local choice and laqi does
not prevent it.

**Record the real responses into mock files.** The natural next step, and what
WireMock and Mockoon offer. Rejected for this ADR: it writes machine-generated
files into the committed definition, which is the [ADR-0004](/decisions/0004-state-outside-git/)
and [three-writers](/concepts/three-writers/) territory and needs its own
decision (redaction, naming, where the files go).

**Proxy by default when a target is configured, with no flag combination
refused.** Fewer rules. Rejected: the one refused combination is the dangerous
one.

**Allow the request to name the target** (`X-Laqi-Upstream`). More flexible.
Rejected: it is a server-side request forgery primitive by design.

**Make the upstream credential part of the committed config.** Rejected:
secrets in a committed file. Configured headers may reference environment
variables (`${NAME}`) instead.

## Consequences

**In favour:**

- laqi is usable against a half-built backend with no change to how mocks are
  written or to the frontend.
- Mock-first precedence is structural; nothing to order or prioritise.
- The sharing guarantees of ADR-0007 are kept, and one is added.

**Against:**

- **A new network egress path.** With `--share` and a token, a visitor with the
  token can reach the upstream through your machine. If the upstream is on a
  private network, the tunnel becomes a door into it. The startup notice names
  the upstream host when both are on; nothing stronger is enforced, because the
  user chose both.
- **Credentials configured as `proxy.headers` are used for every proxied
  request, whoever sent it.** Same exposure, same notice; on the local
  listener the loopback, allowlist and `Origin` rules above apply.
- **Without `proxy.headers`, a non-loopback `--host` makes laqi a fixed-target
  forwarder for the whole network**, with only a notice. A page in the
  developer's browser can also make the machine call an upstream that is only
  reachable from it, when `cors` is `*`; the response stays unreadable to
  that page but the request is sent.
- **A phone or other client behind `--share` cannot pass its own
  `Authorization` to the upstream.** With a token, that header is laqi's
  credential and is dropped. The workarounds are a fixed credential in
  `proxy.headers` (with the exposure above), or a mock for the authenticated
  route. Letting the tunnel token travel in a different header, so the caller's
  `Authorization` could pass, is possible and is not decided here.
- **Response bytes are not rewritten** beyond `Location`. Absolute URLs inside
  JSON bodies still point at the upstream, and cookies keep their `Domain`.
  Frontends that depend on either may need the upstream to be CORS-friendly or
  a base-URL change.
- **Behaviour differs between a developer's machine and CI** when the upstream
  is reachable in one and not in the other. A 502 with the cause is the
  mitigation; the opt-in flag is the other.

## Non-goals

- Recording proxied responses into mock files (a possible later plan and ADR).
- A different upstream per path prefix.
- Rewriting response bodies or cookies.
- WebSocket and server-sent event proxying.
- Adding artificial latency or failures to proxied traffic.
- Mutual TLS, custom CA bundles, or an upstream behind a corporate proxy.

## What would reopen this

1. A user needs two upstreams (a main API and an auth service). Then `proxy`
   becomes a list of prefix-to-target rules.
2. A user hits a response where body URLs or cookies break the frontend. Then
   body and cookie rewriting is decided, with its own cost.
3. Recording is requested. That is a new ADR that builds on this one.
4. Anyone shares an upstream on a private network through `--share` and is
   surprised. Then the startup notice becomes a refusal unless the user passes a
   second explicit flag.
