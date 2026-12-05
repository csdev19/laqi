import type { LaqiEvent, LoadedEndpoint } from '@laqi/core'
import type { LaqiState } from '@laqi/schema'
import { describe, expect, it, vi } from 'vitest'
import { createControlPlaneApp, type ControlPlaneRuntime } from './control-plane-app'

const usersEndpoint: LoadedEndpoint = {
  id: 'GET /users',
  method: 'GET',
  path: '/users',
  default: 'ok',
  responses: { ok: { status: 200, body: [] }, boom: { status: 500, body: {} } },
  file: 'laqi/api.json',
  line: 2,
}

function makeRuntime(overrides: Partial<ControlPlaneRuntime> = {}): ControlPlaneRuntime {
  let state: LaqiState = { scenario: null, overrides: {} }
  return {
    getEndpoints: () => [usersEndpoint],
    getState: () => state,
    setState: (next) => {
      state = next
    },
    getScenarios: () => ({}),
    getStatus: () => ({
      watching: 'laqi/',
      endpointCount: 1,
      address: '127.0.0.1:8000',
      errors: [],
    }),
    createEndpoint: () => ({ ok: true, id: 'GET /new' }),
    updateEndpoint: () => ({ ok: true }),
    deleteEndpoint: () => ({ ok: true }),
    subscribe: () => () => {},
    getLanguages: async () => [],
    getTypes: async () => ({ ok: false, error: 'stub', code: 'not-found' }),
    importSchema: async () => ({ ok: false, error: 'stub', code: 'invalid' }),
    previewBody: async () => ({ ok: false, error: 'stub', code: 'invalid' }),
    regenerateResponse: async () => ({ ok: false, error: 'stub', code: 'not-found' }),
    applyGeneratedBody: () => ({ ok: false, error: 'stub', code: 'not-found' }),
    exportSchema: async () => ({ ok: false, error: 'stub', code: 'invalid' }),
    getCapabilities: async () => ({ inputs: [], exports: { targets: [] } }),
    prepareModule: () => ({ ok: false, error: 'stub', code: 'invalid' }),
    confirmModule: async () => ({ ok: false, error: 'stub', code: 'invalid' }),
    getResponseRevision: () => ({ ok: false, error: 'stub', code: 'not-found' }),
    draftModel: async () => ({ ok: false, error: 'stub', code: 'not-found' }),
    setResponseSchema: () => ({ ok: false, error: 'stub', code: 'not-found' }),
    refreshResponseSchema: async () => ({ ok: false, error: 'stub', code: 'not-found' }),
    ...overrides,
  }
}

describe('GET /api/endpoints', () => {
  it('lists the loaded endpoints', async () => {
    const app = createControlPlaneApp(makeRuntime())
    const res = await app.request('/api/endpoints')
    expect(res.status).toBe(200)
    const body = (await res.json()) as LoadedEndpoint[]
    expect(body).toEqual([usersEndpoint])
  })
})

describe('GET /api/state', () => {
  it('returns the current state', async () => {
    const app = createControlPlaneApp(
      makeRuntime({
        getState: () => ({ scenario: 'checkout-broken', overrides: { 'GET /users': 'boom' } }),
        getScenarios: () => ({ 'checkout-broken': { 'GET /users': 'boom' } }),
      }),
    )
    const res = await app.request('/api/state')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      scenario: 'checkout-broken',
      overrides: { 'GET /users': 'boom' },
    })
  })

  // state.json lives outside git (ADR-0004), so it outlives the files it
  // points into: create GET /test3, serve `error`, switch branch, and the
  // override is still stored while the endpoint is gone. Reporting it would
  // show OVERRIDDEN 1 for nothing, and the panel would send it back on its
  // next flip, where PUT rejected it.
  it('leaves out what no longer resolves: a gone endpoint, a gone response, a gone scenario', async () => {
    const app = createControlPlaneApp(
      makeRuntime({
        getState: () => ({
          scenario: 'removed-scenario',
          overrides: { 'GET /users': 'boom', 'GET /test3': 'error', 'GET /users ': 'ok' },
        }),
      }),
    )
    const app2 = createControlPlaneApp(
      makeRuntime({
        getState: () => ({ scenario: null, overrides: { 'GET /users': 'renamed-away' } }),
      }),
    )

    expect(await (await app.request('/api/state')).json()).toEqual({
      scenario: null,
      overrides: { 'GET /users': 'boom' },
    })
    expect(await (await app2.request('/api/state')).json()).toEqual({
      scenario: null,
      overrides: {},
    })
  })
})

describe('PUT /api/state', () => {
  it('persists a valid state and echoes it back', async () => {
    const setState = vi.fn()
    const app = createControlPlaneApp(makeRuntime({ setState }))

    const res = await app.request('/api/state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenario: null, overrides: { 'GET /users': 'boom' } }),
    })

    expect(res.status).toBe(200)
    expect(setState).toHaveBeenCalledWith({ scenario: null, overrides: { 'GET /users': 'boom' } })
    expect(await res.json()).toEqual({ scenario: null, overrides: { 'GET /users': 'boom' } })
  })

  // `Project.setScenario` (packages/core/src/project.ts) rejects an unknown
  // scenario and lists the available ones, and MCP's `set_scenario` goes
  // through it (packages/mcp/src/server.ts:120). `PUT /api/state` enforces
  // the same rule using `runtime.getScenarios()`, so both writers of
  // state.json agree on what's valid: a typo'd name gets a 400 instead of
  // being stored as if it were active.
  it('rejects a scenario name that is not declared', async () => {
    const setState = vi.fn()
    const app = createControlPlaneApp(
      makeRuntime({
        setState,
        getScenarios: () => ({ 'checkout-broken': { 'GET /users': 'boom' } }),
      }),
    )

    const res = await app.request('/api/state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenario: 'no-such-scenario', overrides: {} }),
    })

    expect(res.status).toBe(400)
    expect(setState).not.toHaveBeenCalled()
  })

  // The other half of the branch-switch bug: a client holding the state it
  // read earlier (an open panel tab, a script) sends the dead override back
  // with its real change. Rejecting the whole write left every flip in the
  // panel failing with "no endpoint with id" until state.json was cleared by
  // hand. What was already stored and no longer resolves is dropped; only
  // what the caller is newly asking for is validated.
  it('drops an override that was already stored and no longer resolves, and keeps the change', async () => {
    const setState = vi.fn()
    const app = createControlPlaneApp(
      makeRuntime({
        setState,
        getState: () => ({ scenario: null, overrides: { 'GET /test3': 'error' } }),
      }),
    )

    const res = await app.request('/api/state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        scenario: null,
        overrides: { 'GET /test3': 'error', 'GET /users': 'boom' },
      }),
    })

    expect(res.status).toBe(200)
    expect(setState).toHaveBeenCalledWith({ scenario: null, overrides: { 'GET /users': 'boom' } })
  })

  it('drops a stored scenario that is no longer declared, and keeps the change', async () => {
    const setState = vi.fn()
    const app = createControlPlaneApp(
      makeRuntime({
        setState,
        getState: () => ({ scenario: 'removed-scenario', overrides: {} }),
      }),
    )

    const res = await app.request('/api/state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenario: 'removed-scenario', overrides: { 'GET /users': 'boom' } }),
    })

    expect(res.status).toBe(200)
    expect(setState).toHaveBeenCalledWith({ scenario: null, overrides: { 'GET /users': 'boom' } })
  })

  it('still rejects a dead override the caller is newly asking for', async () => {
    const setState = vi.fn()
    const app = createControlPlaneApp(
      makeRuntime({
        setState,
        getState: () => ({ scenario: null, overrides: { 'GET /test3': 'error' } }),
      }),
    )

    const res = await app.request('/api/state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenario: null, overrides: { 'GET /test3': 'ok' } }),
    })

    expect(res.status).toBe(400)
    expect(setState).not.toHaveBeenCalled()
  })

  // Same hole as the scenario one, on the other field: an override naming
  // an endpoint that was never loaded would sit in state.json forever,
  // never matched by `resolveResponse` and never surfaced to the caller.
  it('rejects an override naming an endpoint that does not exist', async () => {
    const setState = vi.fn()
    const app = createControlPlaneApp(makeRuntime({ setState }))

    const res = await app.request('/api/state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenario: null, overrides: { 'GET /no-such-endpoint': 'ok' } }),
    })

    expect(res.status).toBe(400)
    expect(setState).not.toHaveBeenCalled()
  })

  it('rejects an override naming a response that is not declared on the endpoint', async () => {
    const setState = vi.fn()
    const app = createControlPlaneApp(makeRuntime({ setState }))

    const res = await app.request('/api/state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenario: null, overrides: { 'GET /users': 'no-such-response' } }),
    })

    expect(res.status).toBe(400)
    expect(setState).not.toHaveBeenCalled()
    // The caller usually just added the response somewhere the server cannot
    // see yet. Naming what is declared is not enough; say what to do.
    const body = (await res.json()) as { message: string }
    expect(body.message).toContain('"no-such-response" is not declared on GET /users')
    expect(body.message).toContain('Available: ok, boom')
    expect(body.message).toMatch(/saved to the mock file before it can be served/)
  })

  it('fills in defaults for a partial body', async () => {
    const setState = vi.fn()
    const app = createControlPlaneApp(makeRuntime({ setState }))

    const res = await app.request('/api/state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })

    expect(res.status).toBe(200)
    expect(setState).toHaveBeenCalledWith({ scenario: null, overrides: {} })
  })

  it('rejects a malformed body with 400 and does not call setState', async () => {
    const setState = vi.fn()
    const app = createControlPlaneApp(makeRuntime({ setState }))

    const res = await app.request('/api/state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ overrides: 42 }),
    })

    expect(res.status).toBe(400)
    expect(setState).not.toHaveBeenCalled()
  })

  it('rejects a body that is not valid JSON at all', async () => {
    const app = createControlPlaneApp(makeRuntime())
    const res = await app.request('/api/state', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: 'not json',
    })
    expect(res.status).toBe(400)
  })
})

describe('unmatched /__laqi paths', () => {
  it('returns a control-plane-flavoured 404, not a bare Hono 404', async () => {
    const app = createControlPlaneApp(makeRuntime())
    const res = await app.request('/api/nope')
    expect(res.status).toBe(404)
    const body = (await res.json()) as { error: string }
    expect(body.error).toBe('laqi-control-plane')
  })
})

describe('GET /api/scenarios', () => {
  it('returns the loaded scenarios', async () => {
    const app = createControlPlaneApp(
      makeRuntime({ getScenarios: () => ({ 'checkout-broken': { 'GET /users': 'boom' } }) }),
    )
    const res = await app.request('/api/scenarios')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ 'checkout-broken': { 'GET /users': 'boom' } })
  })
})

describe('GET /api/status', () => {
  it('returns what the CLI is watching, and load errors', async () => {
    const app = createControlPlaneApp(
      makeRuntime({
        getStatus: () => ({
          watching: 'laqi/',
          endpointCount: 27,
          address: '127.0.0.1:8000',
          errors: [
            {
              file: 'laqi/orders.json',
              line: 14,
              col: 7,
              message: 'trailing comma',
              excerpt: '...',
            },
          ],
        }),
      }),
    )
    const res = await app.request('/api/status')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      watching: 'laqi/',
      endpointCount: 27,
      address: '127.0.0.1:8000',
      errors: [
        { file: 'laqi/orders.json', line: 14, col: 7, message: 'trailing comma', excerpt: '...' },
      ],
    })
  })
})

describe('POST /api/endpoints', () => {
  it('creates the endpoint and returns 201 with its id', async () => {
    const createEndpoint = vi.fn(() => ({ ok: true as const, id: 'POST /orders' }))
    const app = createControlPlaneApp(makeRuntime({ createEndpoint }))

    const res = await app.request('/api/endpoints', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        method: 'POST',
        path: '/orders',
        default: 'created',
        responses: { created: { status: 201, body: {} } },
      }),
    })

    expect(res.status).toBe(201)
    expect(createEndpoint).toHaveBeenCalledWith({
      method: 'POST',
      path: '/orders',
      description: undefined,
      default: 'created',
      responses: { created: { status: 201, body: {} } },
    })
    expect(await res.json()).toEqual({ id: 'POST /orders' })
  })

  it('rejects an unknown HTTP method', async () => {
    const createEndpoint = vi.fn()
    const app = createControlPlaneApp(makeRuntime({ createEndpoint }))

    const res = await app.request('/api/endpoints', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        method: 'FETCH',
        path: '/orders',
        default: 'ok',
        responses: { ok: { status: 200 } },
      }),
    })

    expect(res.status).toBe(400)
    expect(createEndpoint).not.toHaveBeenCalled()
  })

  it('rejects a path that does not start with "/"', async () => {
    const createEndpoint = vi.fn()
    const app = createControlPlaneApp(makeRuntime({ createEndpoint }))

    const res = await app.request('/api/endpoints', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        method: 'GET',
        path: 'orders',
        default: 'ok',
        responses: { ok: { status: 200 } },
      }),
    })

    expect(res.status).toBe(400)
    expect(createEndpoint).not.toHaveBeenCalled()
  })

  it('rejects an invalid endpoint definition (no responses)', async () => {
    const createEndpoint = vi.fn()
    const app = createControlPlaneApp(makeRuntime({ createEndpoint }))

    const res = await app.request('/api/endpoints', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ method: 'GET', path: '/orders', default: 'ok', responses: {} }),
    })

    expect(res.status).toBe(400)
    expect(createEndpoint).not.toHaveBeenCalled()
  })

  it('propagates a failure from the runtime (e.g. duplicate id) as a client error', async () => {
    const createEndpoint = vi.fn(() => ({
      ok: false as const,
      error: '"GET /orders" already exists',
    }))
    const app = createControlPlaneApp(makeRuntime({ createEndpoint }))

    const res = await app.request('/api/endpoints', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        method: 'GET',
        path: '/orders',
        default: 'ok',
        responses: { ok: { status: 200 } },
      }),
    })

    expect(res.status).toBe(409)
    const body = (await res.json()) as { message: string }
    expect(body.message).toContain('already exists')
  })

  it('rejects a path under the reserved /__laqi prefix with 400, before calling createEndpoint', async () => {
    const createEndpoint = vi.fn()
    const app = createControlPlaneApp(makeRuntime({ createEndpoint }))

    const res = await app.request('/api/endpoints', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        method: 'GET',
        path: '/__laqi/panel',
        default: 'ok',
        responses: { ok: { status: 200, body: {} } },
      }),
    })

    expect(res.status).toBe(400)
    expect(createEndpoint).not.toHaveBeenCalled()
  })
})

describe('cross-origin write protection', () => {
  it('rejects a POST with a foreign Origin header with 403, and never calls createEndpoint', async () => {
    const createEndpoint = vi.fn(() => ({ ok: true as const, id: 'GET /pwned' }))
    const app = createControlPlaneApp(makeRuntime({ createEndpoint }))

    const res = await app.request('/api/endpoints', {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=UTF-8', Origin: 'https://evil.example' },
      body: JSON.stringify({
        method: 'GET',
        path: '/pwned',
        default: 'ok',
        responses: { ok: { status: 200, body: {} } },
      }),
    })

    expect(res.status).toBe(403)
    expect(createEndpoint).not.toHaveBeenCalled()
  })

  it('allows a POST with a legitimate local Origin (http://localhost:3000)', async () => {
    const createEndpoint = vi.fn(() => ({ ok: true as const, id: 'GET /orders' }))
    const app = createControlPlaneApp(makeRuntime({ createEndpoint }))

    const res = await app.request('/api/endpoints', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Origin: 'http://localhost:3000' },
      body: JSON.stringify({
        method: 'GET',
        path: '/orders',
        default: 'ok',
        responses: { ok: { status: 200, body: {} } },
      }),
    })

    expect(res.status).toBe(201)
    expect(createEndpoint).toHaveBeenCalled()
  })

  it('allows a POST with no Origin header at all (curl, server-to-server)', async () => {
    const createEndpoint = vi.fn(() => ({ ok: true as const, id: 'GET /orders' }))
    const app = createControlPlaneApp(makeRuntime({ createEndpoint }))

    const res = await app.request('/api/endpoints', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        method: 'GET',
        path: '/orders',
        default: 'ok',
        responses: { ok: { status: 200, body: {} } },
      }),
    })

    expect(res.status).toBe(201)
    expect(createEndpoint).toHaveBeenCalled()
  })

  it('rejects a POST with Origin http://localhost.evil.example (startsWith bypass) with 403, and never calls createEndpoint', async () => {
    const createEndpoint = vi.fn(() => ({ ok: true as const, id: 'GET /pwned' }))
    const app = createControlPlaneApp(makeRuntime({ createEndpoint }))

    const res = await app.request('/api/endpoints', {
      method: 'POST',
      headers: {
        'content-type': 'text/plain;charset=UTF-8',
        Origin: 'http://localhost.evil.example',
      },
      body: JSON.stringify({
        method: 'GET',
        path: '/pwned',
        default: 'ok',
        responses: { ok: { status: 200, body: {} } },
      }),
    })

    expect(res.status).toBe(403)
    expect(createEndpoint).not.toHaveBeenCalled()
  })

  it('rejects a POST with Origin http://127.0.0.1.evil.example (startsWith bypass) with 403, and never calls createEndpoint', async () => {
    const createEndpoint = vi.fn(() => ({ ok: true as const, id: 'GET /pwned' }))
    const app = createControlPlaneApp(makeRuntime({ createEndpoint }))

    const res = await app.request('/api/endpoints', {
      method: 'POST',
      headers: {
        'content-type': 'text/plain;charset=UTF-8',
        Origin: 'http://127.0.0.1.evil.example',
      },
      body: JSON.stringify({
        method: 'GET',
        path: '/pwned',
        default: 'ok',
        responses: { ok: { status: 200, body: {} } },
      }),
    })

    expect(res.status).toBe(403)
    expect(createEndpoint).not.toHaveBeenCalled()
  })

  it('allows a POST with Origin http://[::1]:5173 (IPv6 loopback, e.g. Vite dev server)', async () => {
    const createEndpoint = vi.fn(() => ({ ok: true as const, id: 'GET /orders' }))
    const app = createControlPlaneApp(makeRuntime({ createEndpoint }))

    const res = await app.request('/api/endpoints', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Origin: 'http://[::1]:5173' },
      body: JSON.stringify({
        method: 'GET',
        path: '/orders',
        default: 'ok',
        responses: { ok: { status: 200, body: {} } },
      }),
    })

    expect(res.status).toBe(201)
    expect(createEndpoint).toHaveBeenCalled()
  })
})

describe('PUT /api/endpoints/:id', () => {
  it('updates the endpoint addressed by the URL-encoded id', async () => {
    const updateEndpoint = vi.fn(() => ({ ok: true as const }))
    const app = createControlPlaneApp(makeRuntime({ updateEndpoint }))

    const res = await app.request(`/api/endpoints/${encodeURIComponent('GET /users')}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ default: 'empty', responses: { empty: { status: 200, body: [] } } }),
    })

    expect(res.status).toBe(200)
    expect(updateEndpoint).toHaveBeenCalledWith('GET /users', {
      description: undefined,
      default: 'empty',
      responses: { empty: { status: 200, body: [] } },
    })
  })

  it('returns 404 when the runtime reports the id does not exist', async () => {
    const updateEndpoint = vi.fn(() => ({ ok: false as const, error: 'no endpoint "GET /ghost"' }))
    const app = createControlPlaneApp(makeRuntime({ updateEndpoint }))

    const res = await app.request(`/api/endpoints/${encodeURIComponent('GET /ghost')}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ default: 'ok', responses: { ok: { status: 200 } } }),
    })

    expect(res.status).toBe(404)
  })

  it('rejects an invalid definition with 400', async () => {
    const updateEndpoint = vi.fn()
    const app = createControlPlaneApp(makeRuntime({ updateEndpoint }))

    const res = await app.request(`/api/endpoints/${encodeURIComponent('GET /users')}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ default: 'ok', responses: {} }),
    })

    expect(res.status).toBe(400)
    expect(updateEndpoint).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/endpoints/:id', () => {
  it('deletes the endpoint and returns 204', async () => {
    const deleteEndpoint = vi.fn(() => ({ ok: true as const }))
    const app = createControlPlaneApp(makeRuntime({ deleteEndpoint }))

    const res = await app.request(`/api/endpoints/${encodeURIComponent('GET /users')}`, {
      method: 'DELETE',
    })

    expect(res.status).toBe(204)
    expect(deleteEndpoint).toHaveBeenCalledWith('GET /users')
  })

  it('returns 404 when the id does not exist', async () => {
    const deleteEndpoint = vi.fn(() => ({ ok: false as const, error: 'no endpoint "GET /ghost"' }))
    const app = createControlPlaneApp(makeRuntime({ deleteEndpoint }))

    const res = await app.request(`/api/endpoints/${encodeURIComponent('GET /ghost')}`, {
      method: 'DELETE',
    })
    expect(res.status).toBe(404)
  })
})

describe('GET /events (SSE)', () => {
  it('streams events emitted after the connection opens', async () => {
    let emit: ((event: LaqiEvent) => void) | undefined
    const app = createControlPlaneApp(
      makeRuntime({
        subscribe: (listener) => {
          emit = listener
          return () => {
            emit = undefined
          }
        },
      }),
    )

    const res = await app.request('/events')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')

    const reader = res.body!.getReader()
    const decoder = new TextDecoder()

    // The handler is only "connected" once it's done registering the
    // listener — give it a microtask turn before emitting.
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(emit).toBeDefined()

    emit!({ type: 'endpoints-changed', endpointCount: 5 })

    const { value } = await reader.read()
    const text = decoder.decode(value)
    expect(text).toContain('event: endpoints-changed')
    expect(text).toContain(JSON.stringify({ type: 'endpoints-changed', endpointCount: 5 }))

    await reader.cancel()
  })

  it('unsubscribes when the client disconnects', async () => {
    let unsubscribed = false
    const app = createControlPlaneApp(
      makeRuntime({
        subscribe: () => () => {
          unsubscribed = true
        },
      }),
    )

    const res = await app.request('/events')
    const reader = res.body!.getReader()
    await new Promise((resolve) => setTimeout(resolve, 10))

    await reader.cancel()
    // 150ms: 5x the SSE handler's 30ms poll interval, plenty of margin so
    // this isn't a flaky test from sitting right on the edge.
    await new Promise((resolve) => setTimeout(resolve, 150))

    expect(unsubscribed).toBe(true)
  })
})

describe('ids that contain a percent sign', () => {
  // Hono already decodes the param. An extra decode threw URIError -> 500,
  // and the endpoint became permanently inaccessible from the panel.
  it('does not 500 on a PUT whose id contains a literal %', async () => {
    const res = await createControlPlaneApp(makeRuntime()).request(
      `/api/endpoints/${encodeURIComponent('GET /100%')}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ default: 'ok', responses: { ok: { status: 200 } } }),
      },
    )
    expect(res.status).not.toBe(500)
  })

  it('does not 500 on a DELETE whose id contains a literal %', async () => {
    const res = await createControlPlaneApp(makeRuntime()).request(
      `/api/endpoints/${encodeURIComponent('GET /100%')}`,
      {
        method: 'DELETE',
      },
    )
    expect(res.status).not.toBe(500)
  })
})

describe('generation routes', () => {
  it('GET /api/generate/languages returns the list', async () => {
    const app = createControlPlaneApp(
      makeRuntime({
        getLanguages: async () => [{ name: 'typescript', displayName: 'TypeScript' }],
      }),
    )
    const res = await app.request('/api/generate/languages')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([{ name: 'typescript', displayName: 'TypeScript' }])
  })

  it('GET /api/endpoints/:id/types passes response and lang through, URL-decoded', async () => {
    const getTypes = vi.fn(async () => ({
      ok: true as const,
      code: 'export interface X {}',
      language: 'typescript',
      origin: 'body' as const,
      typeName: 'X',
    }))
    const app = createControlPlaneApp(makeRuntime({ getTypes }))
    const res = await app.request(
      `/api/endpoints/${encodeURIComponent('GET /users')}/types?response=ok&lang=typescript-zod`,
    )
    expect(res.status).toBe(200)
    expect(getTypes).toHaveBeenCalledWith('GET /users', { response: 'ok', lang: 'typescript-zod' })
  })

  it('maps a not-found types failure to 404', async () => {
    const app = createControlPlaneApp(
      makeRuntime({
        getTypes: async () => ({
          ok: false as const,
          error: 'no endpoint',
          code: 'not-found' as const,
        }),
      }),
    )
    expect((await app.request('/api/endpoints/GET%20%2Fnope/types')).status).toBe(404)
  })
})

describe('PUT /api/endpoints/:id/responses/:name/body — the body and its evidence travel together', () => {
  const evidence = { seed: 1, options: { arrayLength: 1 }, bodyHash: 'a'.repeat(64) }

  async function put(payload: unknown) {
    const applyGeneratedBody = vi.fn(() => ({ ok: true as const, revision: 'r2' }))
    const app = createControlPlaneApp(makeRuntime({ applyGeneratedBody }))
    const res = await app.request('/api/endpoints/GET%20%2Fusers/responses/ok/body', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    return { res, applyGeneratedBody }
  }

  it('rejects a request without the evidence key', async () => {
    const { res, applyGeneratedBody } = await put({ body: [{ id: 1 }], revision: 'r1' })

    expect(res.status).toBe(400)
    expect(applyGeneratedBody).not.toHaveBeenCalled()
  })

  it('rejects a request without the body key', async () => {
    const { res, applyGeneratedBody } = await put({ evidence, revision: 'r1' })

    expect(res.status).toBe(400)
    expect(applyGeneratedBody).not.toHaveBeenCalled()
  })

  it('rejects evidence that is not the GenerationEvidence shape', async () => {
    const { res, applyGeneratedBody } = await put({
      body: [],
      evidence: { seed: 'one' },
      revision: 'r1',
    })

    expect(res.status).toBe(400)
    expect(applyGeneratedBody).not.toHaveBeenCalled()
  })

  it('passes a literal null body through as null', async () => {
    const { res, applyGeneratedBody } = await put({ body: null, evidence, revision: 'r1' })

    expect(res.status).toBe(200)
    expect(applyGeneratedBody).toHaveBeenCalledWith(
      'GET /users',
      'ok',
      expect.objectContaining({ body: null, evidence }),
    )
  })
})
