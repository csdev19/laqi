import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigSchema } from '@laqi/schema'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bodyHash } from './canonical-json'
import { Project } from './project'

let root: string
let project: Project

const config = ConfigSchema.parse({})

function writeMocks(contents: unknown, file = 'laqi/api.json') {
  const full = join(root, file)
  mkdirSync(join(full, '..'), { recursive: true })
  writeFileSync(full, JSON.stringify(contents, null, 2), 'utf8')
}

function readMocks(file = 'laqi/api.json'): Record<string, unknown> {
  return JSON.parse(readFileSync(join(root, file), 'utf8')) as Record<string, unknown>
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'laqi-mcp-'))
  writeMocks({
    'GET /users': {
      description: 'the people',
      default: 'ok',
      responses: { ok: { status: 200, body: [] }, boom: { status: 500 } },
    },
    'POST /orders': {
      default: 'created',
      responses: { created: { status: 201 }, error: { status: 500 } },
    },
  })
  writeMocks({ offline: { 'GET /users': 'boom' } }, 'laqi/scenarios.json')
  project = new Project(root, config)
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: string }): T {
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`)
  return result.value
}

describe('listEndpoints', () => {
  it('lists every endpoint with its responses and what is live', () => {
    const { endpoints } = unwrap(project.listEndpoints())
    expect(endpoints).toHaveLength(2)

    const users = endpoints.find((e) => e.id === 'GET /users')!
    expect(users.method).toBe('GET')
    expect(users.description).toBe('the people')
    expect(users.responses.map((r) => r.name)).toEqual(['ok', 'boom'])
    expect(users.live).toEqual({ name: 'ok', layer: 'default' })
  })

  it('surfaces load errors instead of pretending the file is fine', () => {
    writeFileSync(join(root, 'laqi', 'broken.json'), '{ nope', 'utf8')
    const { errors } = unwrap(project.listEndpoints())
    expect(errors.length).toBeGreaterThan(0)
  })
})

describe('setResponse', () => {
  it('writes an override and reports the new live layer', () => {
    const view = unwrap(project.setResponse('GET /users', 'boom'))
    expect(view.live).toEqual({ name: 'boom', layer: 'state' })
    expect(unwrap(project.getState()).overrides).toEqual({ 'GET /users': 'boom' })
  })

  it('clears the override with null and returns to the file default', () => {
    project.setResponse('GET /users', 'boom')
    const view = unwrap(project.setResponse('GET /users', null))
    expect(view.live).toEqual({ name: 'ok', layer: 'default' })
    expect(unwrap(project.getState()).overrides).toEqual({})
  })

  it('refuses a response the endpoint does not declare, and lists the real ones', () => {
    const result = project.setResponse('GET /users', 'ghost')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toContain('not declared')
      expect(result.error).toContain('saved to the mock file before it can be served')
      expect(result.error).toContain('ok, boom')
    }
  })

  it('tells readers of an undeclared response to save the endpoint first', () => {
    const result = project.getResponse('GET /users', 'ghost')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error).toContain('saved to the mock file before it can be served')
    }
  })

  it('refuses an unknown endpoint and hints at the known ids', () => {
    const result = project.setResponse('GET /nope', 'ok')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('GET /users')
  })

  it('does not write state when it refuses', () => {
    project.setResponse('GET /users', 'ghost')
    expect(unwrap(project.getState()).overrides).toEqual({})
  })
})

describe('setScenario', () => {
  it('activates a scenario and reports what it moved', () => {
    const result = unwrap(project.setScenario('offline'))
    expect(result.scenario).toBe('offline')
    expect(result.moved.map((v) => v.id)).toEqual(['GET /users'])
    expect(result.moved[0]!.live).toEqual({ name: 'boom', layer: 'scenario' })
  })

  it('deactivates with null', () => {
    project.setScenario('offline')
    expect(unwrap(project.setScenario(null)).scenario).toBeNull()
    expect(unwrap(project.getState()).scenario).toBeNull()
  })

  it('refuses an unknown scenario and names the real ones', () => {
    const result = project.setScenario('nope')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('offline')
  })

  it('says so plainly when no scenarios are declared at all', () => {
    rmSync(join(root, 'laqi', 'scenarios.json'))
    const result = project.setScenario('nope')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('no scenarios are declared')
  })

  it('lets a per-endpoint override beat the active scenario', () => {
    project.setScenario('offline')
    const view = unwrap(project.setResponse('GET /users', 'ok'))
    expect(view.live).toEqual({ name: 'ok', layer: 'state' })
  })
})

describe('createEndpoint', () => {
  it('writes the endpoint to the mocks folder and serves it back', () => {
    const created = unwrap(
      project.createEndpoint({
        method: 'get',
        path: '/health',
        default: 'ok',
        responses: { ok: { status: 200, body: { up: true } } },
      }),
    )
    expect(created.id).toBe('GET /health')
    expect(readMocks()).toHaveProperty(['GET /health'])
    expect(unwrap(project.listEndpoints()).endpoints.map((e) => e.id)).toContain('GET /health')
  })

  it('refuses a duplicate id and names the file that already has it', () => {
    const result = project.createEndpoint({
      method: 'GET',
      path: '/users',
      default: 'ok',
      responses: { ok: { status: 200 } },
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('laqi/api.json')
  })

  it('refuses a path without a leading slash', () => {
    const result = project.createEndpoint({
      method: 'GET',
      path: 'health',
      default: 'ok',
      responses: { ok: { status: 200 } },
    })
    expect(result.ok).toBe(false)
  })

  it('refuses an unknown method', () => {
    const result = project.createEndpoint({
      method: 'FETCH',
      path: '/health',
      default: 'ok',
      responses: { ok: { status: 200 } },
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('unknown HTTP method')
  })

  it('refuses a default naming a response that does not exist', () => {
    const result = project.createEndpoint({
      method: 'GET',
      path: '/health',
      default: 'ghost',
      responses: { ok: { status: 200 } },
    })
    expect(result.ok).toBe(false)
  })
})

describe('updateEndpoint', () => {
  it('rewrites the definition in the file it came from', () => {
    unwrap(
      project.updateEndpoint('GET /users', {
        default: 'ok',
        responses: { ok: { status: 200, body: { changed: true } } },
      }),
    )
    expect(readMocks()['GET /users']).toEqual({
      default: 'ok',
      responses: { ok: { status: 200, body: { changed: true } } },
    })
  })

  it('refuses an unknown endpoint', () => {
    expect(
      project.updateEndpoint('GET /nope', { default: 'ok', responses: { ok: { status: 200 } } }).ok,
    ).toBe(false)
  })
})

describe('deleteEndpoint', () => {
  it('removes it from the file', () => {
    unwrap(project.deleteEndpoint('POST /orders'))
    expect(readMocks()).not.toHaveProperty(['POST /orders'])
  })

  it('drops a dangling override so state never names a deleted endpoint', () => {
    project.setResponse('POST /orders', 'error')
    unwrap(project.deleteEndpoint('POST /orders'))
    expect(unwrap(project.getState()).overrides).toEqual({})
  })

  it('leaves other endpoints and their overrides alone', () => {
    project.setResponse('GET /users', 'boom')
    unwrap(project.deleteEndpoint('POST /orders'))
    expect(unwrap(project.getState()).overrides).toEqual({ 'GET /users': 'boom' })
  })
})

describe('getState', () => {
  it('reports only what is off its default, not the whole table', () => {
    project.setResponse('GET /users', 'boom')
    const state = unwrap(project.getState())
    expect(state.active.map((v) => v.id)).toEqual(['GET /users'])
    expect(state.scenarios).toEqual(['offline'])
  })

  it('is empty on a clean project', () => {
    const state = unwrap(project.getState())
    expect(state).toMatchObject({ scenario: null, overrides: {}, active: [] })
  })

  // state.json is outside git: a branch switch can take away the endpoint,
  // the response or the scenario it names. An agent must not be told an
  // override is set that can never be served.
  it('leaves out entries that no longer resolve', () => {
    project.setResponse('GET /users', 'boom')
    project.setResponse('POST /orders', 'error')
    project.setScenario('offline')
    writeMocks({
      'GET /users': { default: 'ok', responses: { ok: { status: 200, body: [] } } },
    })
    writeMocks({}, 'laqi/scenarios.json')

    const state = unwrap(project.getState())
    expect(state).toMatchObject({ scenario: null, overrides: {}, active: [] })
  })
})

describe('resetState', () => {
  it('clears overrides and the scenario, and counts what it cleared', () => {
    project.setResponse('GET /users', 'boom')
    project.setScenario('offline')
    expect(unwrap(project.resetState()).cleared).toBe(2)
    expect(unwrap(project.getState())).toMatchObject({ scenario: null, overrides: {} })
  })
})

describe('createEndpoint — validation runs before the write', () => {
  it('refuses the reserved control-panel prefix', () => {
    const result = project.createEndpoint({
      method: 'GET',
      path: '/__laqi/steal',
      default: 'ok',
      responses: { ok: { status: 200 } },
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('reserved')
  })

  it('refuses an unreachable .. path', () => {
    const result = project.createEndpoint({
      method: 'GET',
      path: '/../../escaped',
      default: 'ok',
      responses: { ok: { status: 200 } },
    })
    expect(result.ok).toBe(false)
  })

  it('leaves the mock file untouched when it refuses', () => {
    const before = readMocks()
    project.createEndpoint({
      method: 'GET',
      path: '/__laqi/steal',
      default: 'ok',
      responses: { ok: { status: 200 } },
    })
    project.createEndpoint({
      method: 'GET',
      path: '/../escaped',
      default: 'ok',
      responses: { ok: { status: 200 } },
    })
    expect(readMocks()).toEqual(before)
  })
})

describe('createEndpoints (batched)', () => {
  it('writes them all in one pass', () => {
    const result = unwrap(
      project.createEndpoints([
        { method: 'GET', path: '/a', default: 'ok', responses: { ok: { status: 200 } } },
        { method: 'POST', path: '/b', default: 'ok', responses: { ok: { status: 201 } } },
      ]),
    )
    expect(result.created).toEqual(['GET /a', 'POST /b'])
    expect(result.rejected).toEqual([])

    const file = readMocks()
    expect(file).toHaveProperty(['GET /a'])
    expect(file).toHaveProperty(['POST /b'])
  })

  it('rejects the bad ones and still writes the good ones', () => {
    const result = unwrap(
      project.createEndpoints([
        { method: 'GET', path: '/good', default: 'ok', responses: { ok: { status: 200 } } },
        { method: 'GET', path: '/users', default: 'ok', responses: { ok: { status: 200 } } },
        { method: 'FETCH', path: '/nope', default: 'ok', responses: { ok: { status: 200 } } },
        { method: 'GET', path: '/__laqi/steal', default: 'ok', responses: { ok: { status: 200 } } },
      ]),
    )
    expect(result.created).toEqual(['GET /good'])
    expect(result.rejected.map((r) => r.id)).toEqual([
      'GET /users',
      'FETCH /nope',
      'GET /__laqi/steal',
    ])
    expect(readMocks()).toHaveProperty(['GET /good'])
  })

  it('catches a collision between two entries of the same batch', () => {
    // Two operations from the same spec can collide with each other, not
    // just with what was already in the file.
    const result = unwrap(
      project.createEndpoints([
        { method: 'GET', path: '/dup', default: 'ok', responses: { ok: { status: 200 } } },
        { method: 'GET', path: '/dup', default: 'ok', responses: { ok: { status: 500 } } },
      ]),
    )
    expect(result.created).toEqual(['GET /dup'])
    expect(result.rejected).toHaveLength(1)
  })

  it('leaves the file untouched when the batch is empty', () => {
    const before = readMocks()
    expect(unwrap(project.createEndpoints([])).created).toEqual([])
    expect(readMocks()).toEqual(before)
  })

  it('produces the same result as creating them one by one', () => {
    const inputs = [
      { method: 'GET', path: '/x1', default: 'ok', responses: { ok: { status: 200 } } },
      { method: 'GET', path: '/x2', default: 'ok', responses: { ok: { status: 200 } } },
    ]
    project.createEndpoints(inputs)
    const batched = readMocks()

    for (const id of ['GET /x1', 'GET /x2']) project.deleteEndpoint(id)
    for (const input of inputs) project.createEndpoint(input)

    expect(readMocks()).toEqual(batched)
  })
})

describe('getResponseBody', () => {
  it('returns the body of the named response', () => {
    expect(unwrap(project.getResponseBody('GET /users', 'ok'))).toEqual([])
  })

  it('defaults to the endpoint default when no response name is given', () => {
    expect(unwrap(project.getResponseBody('GET /users'))).toEqual([])
  })

  it('refuses an unknown endpoint and hints at the known ids', () => {
    const result = project.getResponseBody('GET /nope')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('not-found')
      expect(result.error).toContain('GET /users')
    }
  })

  it('refuses an undeclared response and lists the real ones', () => {
    const result = project.getResponseBody('GET /users', 'ghost')
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.code).toBe('not-found')
      expect(result.error).toContain('not declared')
      expect(result.error).toContain('ok, boom')
      expect(result.error).toContain('saved to the mock file before it can be served')
    }
  })
})

describe('the incoming path is normalised too, not just the file keys', () => {
  // The duplicate check normalized the FILE keys but built the id from the
  // raw path. One extra space dodged it, leaving two keys with the same id,
  // and the route table killed both.
  it('refuses a duplicate whose path only differs in whitespace', () => {
    for (const path of ['/users ', ' /users', '/users  ']) {
      const result = project.createEndpoint({
        method: 'GET',
        path,
        default: 'ok',
        responses: { ok: { status: 200 } },
      })
      expect(result.ok, JSON.stringify(path)).toBe(false)
    }
  })

  it('leaves the project loadable — no self-inflicted route collision', () => {
    project.createEndpoint({
      method: 'GET',
      path: '/users ',
      default: 'ok',
      responses: { ok: { status: 200 } },
    })

    const listed = unwrap(project.listEndpoints())
    expect(listed.errors).toEqual([])
    expect(listed.endpoints.map((e) => e.id)).toContain('GET /users')
  })

  it('normalises the id it reports back when a create succeeds', () => {
    const created = unwrap(
      project.createEndpoint({
        method: 'get',
        path: '/health ',
        default: 'ok',
        responses: { ok: { status: 200 } },
      }),
    )
    expect(created.id).toBe('GET /health')
    expect(Object.keys(readMocks())).toContain('GET /health')
  })

  it('catches the same thing in a batch', () => {
    const result = unwrap(
      project.createEndpoints([
        { method: 'GET', path: '/dup', default: 'ok', responses: { ok: { status: 200 } } },
        { method: 'GET', path: '/dup ', default: 'ok', responses: { ok: { status: 200 } } },
      ]),
    )
    expect(result.created).toEqual(['GET /dup'])
    expect(result.rejected).toHaveLength(1)
  })
})

describe('scaffoldResponses', () => {
  beforeEach(() => {
    writeMocks({
      'GET /orders/:id': {
        default: 'ok',
        responses: { ok: { status: 200, body: { id: 1, total: 42 } } },
      },
      'GET /orders': { default: 'ok', responses: { ok: { status: 200, body: [] } } },
    })
  })

  it('adds the family the endpoint is missing', () => {
    const result = project.scaffoldResponses('GET /orders/:id')
    expect(result.ok).toBe(true)

    const written = readMocks()['GET /orders/:id'] as { responses: Record<string, unknown> }
    expect(Object.keys(written.responses)).toEqual(['ok', 'not-found', 'error'])
  })

  it('keeps the body of a response someone already wrote', () => {
    // The scaffold reads through the loaded endpoint, which carries bodies.
    // Rebuilding the definition from the endpoint LIST would drop them,
    // because that view only carries names and statuses.
    project.scaffoldResponses('GET /orders/:id')

    const written = readMocks()['GET /orders/:id'] as {
      responses: Record<string, { body?: unknown }>
    }
    expect(written.responses.ok!.body).toEqual({ id: 1, total: 42 })
  })

  it('leaves the default pointing where it pointed', () => {
    project.scaffoldResponses('GET /orders/:id')
    expect((readMocks()['GET /orders/:id'] as { default: string }).default).toBe('ok')
  })

  it('gives a collection an empty case rather than a not-found', () => {
    project.scaffoldResponses('GET /orders')
    const written = readMocks()['GET /orders'] as { responses: Record<string, unknown> }
    expect(Object.keys(written.responses)).toEqual(['ok', 'empty', 'error'])
  })

  it('reports that there is nothing to add, without rewriting the file', () => {
    project.scaffoldResponses('GET /orders/:id')
    const before = JSON.stringify(readMocks())

    const second = project.scaffoldResponses('GET /orders/:id')
    expect(second.ok).toBe(true)
    if (second.ok) expect(second.value.added).toEqual([])
    expect(JSON.stringify(readMocks())).toBe(before)
  })

  it('fails on an endpoint that does not exist', () => {
    const result = project.scaffoldResponses('GET /nope')
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('not-found')
  })
})

/** Evidence that truthfully describes `body`. */
const evidenceFor = (body: unknown) => ({
  seed: 9,
  options: { arrayLength: 1 },
  bodyHash: bodyHash(body),
})

describe('applyGeneratedBody — the body and its evidence are one fact', () => {
  const schema = {
    name: 'User',
    document: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object' },
    source: { kind: 'typescript-paste' as const },
    diagnostics: [],
  }
  const oldBody = [{ id: 1 }]
  const newBody = [{ id: 2 }]

  /** A response laqi vouches for, so only the apply checks under test can refuse. */
  function seedGenerated(): { revision: string; before: string } {
    writeMocks({
      'GET /users': {
        default: 'ok',
        responses: {
          ok: { status: 200, body: oldBody, schema, generation: evidenceFor(oldBody) },
        },
      },
    })
    const revision = unwrap(project.getResponseRevision('GET /users', 'ok'))
    return { revision, before: readFileSync(join(root, 'laqi/api.json'), 'utf8') }
  }

  function expectRefused(result: { ok: boolean; error?: string }, before: string, reason: RegExp) {
    expect(result.ok).toBe(false)
    expect(result.error).toMatch(reason)
    // Byte for byte: a refused write must not even reformat the file.
    expect(readFileSync(join(root, 'laqi/api.json'), 'utf8')).toBe(before)
  }

  it('applies a body with matching evidence', () => {
    const { revision } = seedGenerated()

    const result = project.applyGeneratedBody({
      id: 'GET /users',
      body: newBody,
      generation: evidenceFor(newBody),
      revision,
    })

    expect(result.ok).toBe(true)
    const stored = (readMocks()['GET /users'] as { responses: Record<string, unknown> }).responses
    expect(stored['ok']).toMatchObject({ body: newBody, generation: evidenceFor(newBody) })
  })

  it('refuses a missing evidence key and leaves the stored response unchanged', () => {
    const { revision, before } = seedGenerated()

    const result = project.applyGeneratedBody({
      id: 'GET /users',
      body: newBody,
      generation: undefined,
      revision,
    })

    expectRefused(result, before, /evidence/i)
  })

  it('refuses a missing body key even with confirm unset, and leaves the stored response unchanged', () => {
    const { revision, before } = seedGenerated()

    const result = project.applyGeneratedBody({
      id: 'GET /users',
      body: undefined,
      generation: evidenceFor(newBody),
      revision,
    })

    expectRefused(result, before, /body/i)
  })

  it('refuses a body whose hash is not the evidence’s, and writes nothing', () => {
    const { revision, before } = seedGenerated()

    const result = project.applyGeneratedBody({
      id: 'GET /users',
      body: [{ id: 3, handWritten: true }],
      generation: evidenceFor(newBody),
      revision,
    })

    expectRefused(result, before, /bodyHash|hash/i)
  })

  it('refuses evidence that is not the GenerationEvidence shape', () => {
    const { revision, before } = seedGenerated()

    const result = project.applyGeneratedBody({
      id: 'GET /users',
      body: newBody,
      generation: { seed: 'nine', bodyHash: 'not-a-hash' },
      revision,
    })

    expectRefused(result, before, /evidence/i)
  })

  it('stores a literal null body as null, distinct from removing the key', () => {
    const { revision } = seedGenerated()

    const result = project.applyGeneratedBody({
      id: 'GET /users',
      body: null,
      generation: evidenceFor(null),
      revision,
    })

    expect(result.ok).toBe(true)
    const stored = (readMocks()['GET /users'] as { responses: Record<string, object> }).responses
    expect(stored['ok']).toHaveProperty('body', null)
    expect(stored['ok']).toHaveProperty('generation', evidenceFor(null))
  })
})
