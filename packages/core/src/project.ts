import { join, resolve } from 'node:path'
import { bodyHash } from './canonical-json'
import { loadMocks, type LoadedEndpoint, type LoadError } from './loader'
import { resolveResponse } from './resolve'
import { buildRouteTable } from './route-table'
import { StateStore } from './state-store'
import { undeclaredResponseMessage } from './undeclared-response'
import {
  createEndpointInFile,
  createEndpointsInFile,
  deleteEndpointFromFile,
  readResponseRevision,
  updateEndpointInFile,
  updateResponseInFile,
  type ConflictReason,
} from './writer'
import {
  formatEndpointId,
  GenerationEvidenceSchema,
  isHttpMethod,
  parseEndpointKey,
  suggestResponses,
  type EndpointDefinition,
  type HttpMethod,
  type LaqiConfig,
  type LaqiState,
  type MockResponse,
  type Scenarios,
} from '@laqi/schema'

/**
 * Why it failed, so the caller can pick the right HTTP status.
 *
 * - `invalid`   the input is malformed → 400
 * - `conflict`  clashes with something that already exists → 409
 * - `not-found` what was asked to be touched doesn't exist → 404
 */
export type ProjectFailure = 'invalid' | 'conflict' | 'not-found'

export type ProjectResult<T> =
  | { ok: true; value: T }
  | {
      ok: false
      error: string
      code: ProjectFailure
      /**
       * Present when the failure was a concurrent-write refusal. Carries the
       * revision that is current now, so a caller that decides to go ahead
       * can retry without a second round trip to read it.
       */
      conflict?: { reason: ConflictReason; revision: string }
    }

const ok = <T>(value: T): ProjectResult<T> => ({ ok: true, value })
const fail = <T>(error: string, code: ProjectFailure = 'invalid'): ProjectResult<T> => ({
  ok: false,
  error,
  code,
})

export type EndpointView = {
  id: string
  method: string
  path: string
  description?: string
  file: string
  /** All declared responses, with their status. */
  responses: { name: string; status: number; delay?: number }[]
  /** The file's default. */
  default: string
  /** What's being served right now and which layer decided it. */
  live: { name: string; layer: string }
}

/**
 * Everything the MCP tools know how to do to a laqi project.
 *
 * Works directly on the files, not against a running server: the mock
 * server reads the state on every request and the watcher picks up file
 * changes, so an agent can create mocks with laqi turned off and they work
 * once you turn it on. Every operation reloads from disk because the panel,
 * the editor, and the developer themselves all write the same files.
 */
export class Project {
  private readonly store: StateStore

  constructor(
    private readonly root: string,
    private readonly config: LaqiConfig,
  ) {
    this.store = new StateStore(root)
  }

  private load(): {
    endpoints: LoadedEndpoint[]
    byId: Map<string, LoadedEndpoint>
    scenarios: Scenarios
    errors: LoadError[]
    source: 'dir' | 'file' | 'none'
  } {
    const loaded = loadMocks({ root: this.root, dir: this.config.dir, file: this.config.file })
    const { table, errors } = buildRouteTable(loaded.endpoints)
    return {
      endpoints: table.endpoints,
      byId: table.byId,
      scenarios: loaded.scenarios,
      errors: [...loaded.errors, ...errors],
      source: loaded.source,
    }
  }

  /** Where a new endpoint goes: the single file, or laqi/api.json. */
  private targetFile(source: 'dir' | 'file' | 'none'): string {
    return source === 'file' ? this.config.file : join(this.config.dir, 'api.json')
  }

  /**
   * The area every write is confined to: the two places laqi was pointed at
   * for its mocks. Not the working directory — `--dir` and `--file` may
   * resolve outside it, and laqi has to be able to write the files it
   * reads. Both are listed because which one is in play depends on what is
   * on disk, and a project can go from one to the other without a restart.
   */
  private bounds(): string[] {
    return [resolve(this.root, this.config.dir), resolve(this.root, this.config.file)]
  }

  private view(endpoint: LoadedEndpoint, state: LaqiState, scenarios: Scenarios): EndpointView {
    const resolution = resolveResponse({ endpoint, state, scenarios })
    return {
      id: endpoint.id,
      method: endpoint.method,
      path: endpoint.path,
      description: endpoint.description,
      file: endpoint.file,
      responses: Object.entries(endpoint.responses).map(([name, response]) => ({
        name,
        status: response.status,
        delay: response.delay,
      })),
      default: endpoint.default,
      live: { name: resolution.name, layer: resolution.layer },
    }
  }

  listEndpoints(): ProjectResult<{ endpoints: EndpointView[]; errors: LoadError[] }> {
    const { endpoints, scenarios, errors } = this.load()
    const state = this.store.read()
    return ok({ endpoints: endpoints.map((e) => this.view(e, state, scenarios)), errors })
  }

  getState(): ProjectResult<{
    scenario: string | null
    overrides: Record<string, string>
    scenarios: string[]
    /** Only the endpoints that are NOT on their default: the rest is noise. */
    active: EndpointView[]
  }> {
    const { endpoints, byId, scenarios } = this.load()
    const state = this.store.read()
    // Only what still resolves. state.json is outside git (ADR-0004), so a
    // branch switch can take away the endpoint, response or scenario an
    // entry names; reporting it would claim a state that is never served.
    // The control plane's GET /api/state applies the same rule.
    return ok({
      scenario:
        state.scenario !== null && Object.hasOwn(scenarios, state.scenario) ? state.scenario : null,
      overrides: Object.fromEntries(
        Object.entries(state.overrides).filter(([id, response]) => {
          const endpoint = byId.get(id)
          return endpoint !== undefined && Object.hasOwn(endpoint.responses, response)
        }),
      ),
      scenarios: Object.keys(scenarios),
      active: endpoints
        .map((e) => this.view(e, state, scenarios))
        .filter((view) => view.live.layer !== 'default'),
    })
  }

  createEndpoint(input: {
    method: string
    path: string
    description?: string
    default: string
    responses: EndpointDefinition['responses']
  }): ProjectResult<{ id: string; file: string }> {
    const method = input.method.toUpperCase()
    if (!isHttpMethod(method)) return fail(`unknown HTTP method ${JSON.stringify(input.method)}`)

    // The same validation that runs when loading the file: reserved prefix,
    // well-formed path, reachable segments. If this weren't done here, the
    // endpoint would get written and only fail on the next reload — the
    // user's file would end up broken by a tool that said "ok".
    // The id is built from the ALREADY NORMALIZED path that parseEndpointKey
    // returns, not from the raw one. With the raw one, a path with extra
    // spaces ("/users ") produced a different id that dodged both the
    // duplicate check and the writer's, leaving two keys that normalize to
    // the same id — a collision in the route table, killing the endpoint
    // that was already working.
    const parsed = parseEndpointKey(formatEndpointId(method as HttpMethod, input.path))
    if (!parsed.ok) return fail(parsed.error)
    const id = formatEndpointId(parsed.value.method, parsed.value.path)

    const { byId, source } = this.load()

    // Reject here and not in the writer: the writer only sees one file, and
    // in folder mode an id that already exists in ANOTHER file would get
    // written just the same — and the route table would reject both sides,
    // killing the one that was already working.
    const existing = byId.get(id)
    if (existing)
      return fail(`${JSON.stringify(id)} already exists in ${existing.file}`, 'conflict')

    const file = this.targetFile(source)
    const result = createEndpointInFile({
      root: this.root,
      bounds: this.bounds(),
      file,
      id,
      definition: {
        description: input.description,
        default: input.default,
        responses: input.responses,
      },
    })

    return result.ok ? ok({ id, file }) : fail(result.error)
  }

  /**
   * Creates many endpoints at once. Exists because `import_openapi` used to
   * call `createEndpoint` once per operation, and each call reloads and
   * re-parses ALL the mock files and then rewrites the entire target file —
   * O(n^2) disk work, plus a watcher reload for every endpoint. A 150
   * operation spec did 150 of each.
   *
   * This loads once, validates everything, and writes once.
   */
  createEndpoints(
    inputs: {
      method: string
      path: string
      description?: string
      default: string
      responses: EndpointDefinition['responses']
    }[],
  ): ProjectResult<{ created: string[]; rejected: { id: string; error: string }[] }> {
    const { byId, source } = this.load()
    const file = this.targetFile(source)

    const created: string[] = []
    const rejected: { id: string; error: string }[] = []
    const definitions: { id: string; definition: EndpointDefinition }[] = []
    // New ids also count as taken: two operations from the same spec can
    // collide with each other, not just against what already existed.
    const taken = new Set(byId.keys())

    for (const input of inputs) {
      const method = input.method.toUpperCase()
      if (!isHttpMethod(method)) {
        rejected.push({
          id: `${input.method} ${input.path}`,
          error: `unknown HTTP method ${JSON.stringify(input.method)}`,
        })
        continue
      }

      // Same normalization as createEndpoint: see the comment above.
      const raw = formatEndpointId(method as HttpMethod, input.path)
      const parsed = parseEndpointKey(raw)
      if (!parsed.ok) {
        rejected.push({ id: raw, error: parsed.error })
        continue
      }
      const id = formatEndpointId(parsed.value.method, parsed.value.path)
      if (taken.has(id)) {
        rejected.push({
          id,
          error: `${JSON.stringify(id)} already exists in ${byId.get(id)?.file ?? file}`,
        })
        continue
      }

      taken.add(id)
      definitions.push({
        id,
        definition: {
          description: input.description,
          default: input.default,
          responses: input.responses,
        },
      })
      created.push(id)
    }

    if (definitions.length > 0) {
      const result = createEndpointsInFile({
        root: this.root,
        bounds: this.bounds(),
        file,
        entries: definitions,
      })
      if (!result.ok) return fail(result.error)
    }

    return ok({ created, rejected })
  }

  updateEndpoint(
    id: string,
    definition: EndpointDefinition,
  ): ProjectResult<{ id: string; file: string }> {
    const existing = this.load().byId.get(id)
    if (existing === undefined) return fail(this.unknownEndpoint(id), 'not-found')

    const result = updateEndpointInFile({
      root: this.root,
      bounds: this.bounds(),
      file: existing.file,
      id,
      definition,
    })
    return result.ok ? ok({ id, file: existing.file }) : fail(result.error)
  }

  /**
   * Adds the responses the endpoint probably wants and does not have yet,
   * chosen by its method and path shape.
   *
   * Read-modify-write happens here, on the LOADED endpoint, because that is
   * the only shape that carries bodies. Rebuilding the definition from
   * `listEndpoints` would look equivalent and would silently erase every
   * body in the file — `EndpointView.responses` is names and statuses only.
   *
   * Adding nothing is a success, not an error: asking twice is a reasonable
   * thing for an agent to do, and the second call must not rewrite the file.
   */
  scaffoldResponses(id: string): ProjectResult<{ id: string; file: string; added: string[] }> {
    const existing = this.load().byId.get(id)
    if (existing === undefined) return fail(this.unknownEndpoint(id), 'not-found')

    const missing = suggestResponses({
      method: existing.method,
      path: existing.path,
      existing: Object.keys(existing.responses),
    })

    if (missing.length === 0) return ok({ id, file: existing.file, added: [] })

    const result = updateEndpointInFile({
      root: this.root,
      bounds: this.bounds(),
      file: existing.file,
      id,
      definition: {
        description: existing.description,
        // Unchanged on purpose: the scaffold adds alternatives, it does not
        // change what the server is serving right now.
        default: existing.default,
        responses: {
          ...existing.responses,
          ...Object.fromEntries(
            missing.map((suggestion) => [suggestion.name, suggestion.response]),
          ),
        },
      },
    })
    if (!result.ok) return fail(result.error)

    return ok({ id, file: existing.file, added: missing.map((suggestion) => suggestion.name) })
  }

  deleteEndpoint(id: string): ProjectResult<{ id: string; file: string }> {
    const existing = this.load().byId.get(id)
    if (existing === undefined) return fail(this.unknownEndpoint(id), 'not-found')

    const result = deleteEndpointFromFile({
      root: this.root,
      bounds: this.bounds(),
      file: existing.file,
      id,
    })
    if (!result.ok) return fail(result.error)

    // An override left dangling from a deleted endpoint would make the
    // state name something that no longer exists.
    const state = this.store.read()
    if (state.overrides[id] !== undefined) {
      const overrides = { ...state.overrides }
      delete overrides[id]
      this.store.write({ ...state, overrides })
    }

    return ok({ id, file: existing.file })
  }

  /** `response: null` clears the override and returns the endpoint to its default. */
  setResponse(id: string, response: string | null): ProjectResult<EndpointView> {
    const { byId, scenarios } = this.load()
    const endpoint = byId.get(id)
    if (endpoint === undefined) return fail(this.unknownEndpoint(id), 'not-found')

    if (response !== null && !Object.hasOwn(endpoint.responses, response)) {
      return fail(
        undeclaredResponseMessage({
          name: response,
          id,
          declared: Object.keys(endpoint.responses),
        }),
      )
    }

    const state = this.store.read()
    const overrides = { ...state.overrides }
    if (response === null) delete overrides[id]
    else overrides[id] = response

    const next = { ...state, overrides }
    this.store.write(next)
    return ok(this.view(endpoint, next, scenarios))
  }

  /** `name: null` deactivates the active scenario. */
  setScenario(
    name: string | null,
  ): ProjectResult<{ scenario: string | null; moved: EndpointView[] }> {
    const { endpoints, scenarios } = this.load()

    if (name !== null && !Object.hasOwn(scenarios, name)) {
      const available = Object.keys(scenarios)
      return fail(
        available.length === 0
          ? `no scenarios are declared — add a scenarios.json next to your mocks`
          : `unknown scenario ${JSON.stringify(name)}. Available: ${available.join(', ')}`,
      )
    }

    const state = this.store.read()
    const next = { ...state, scenario: name }
    this.store.write(next)

    return ok({
      scenario: name,
      moved: endpoints
        .map((e) => this.view(e, next, scenarios))
        .filter((view) => view.live.layer === 'scenario'),
    })
  }

  resetState(): ProjectResult<{ cleared: number }> {
    const state = this.store.read()
    const cleared = Object.keys(state.overrides).length + (state.scenario === null ? 0 : 1)
    this.store.write({ scenario: null, overrides: {} })
    return ok({ cleared })
  }

  /**
   * One response, whole. A caller that needs to know how a body was produced
   * needs the schema and evidence beside it, not just the bytes.
   */
  getResponse(id: string, responseName?: string): ProjectResult<MockResponse> {
    const endpoint = this.load().byId.get(id)
    if (endpoint === undefined) return fail(this.unknownEndpoint(id), 'not-found')

    const name = responseName ?? endpoint.default
    const response = endpoint.responses[name]
    if (response === undefined) {
      return fail(
        undeclaredResponseMessage({ name, id, declared: Object.keys(endpoint.responses) }),
        'not-found',
      )
    }
    return ok(response)
  }

  /**
   * What the caller must quote back to change this response. See
   * `responseRevision` for why it is read from the raw file.
   */
  getResponseRevision(id: string, responseName?: string): ProjectResult<string> {
    const located = this.locate(id, responseName)
    if (!located.ok) return located

    const result = readResponseRevision({
      root: this.root,
      bounds: this.bounds(),
      file: located.value.file,
      id,
      response: located.value.name,
    })
    return result.ok ? ok(result.revision) : fail(result.error)
  }

  /**
   * Replaces a response's body with one laqi generated, together with the
   * evidence that says how.
   *
   * The two are written in one operation because they are one fact: a body
   * with someone else's evidence beside it would claim a provenance it does
   * not have, and the next regenerate would trust that claim.
   *
   * Refuses when the response changed since `revision` was read, or when the
   * body about to be overwritten is not one laqi vouches for — `confirm`
   * waives the second, never the first.
   *
   * Also refuses before touching the file when the pair is not one fact: a
   * missing body or evidence, evidence that is not the evidence shape, or a
   * body that is not the one the evidence hashes. `confirm` waives none of
   * these, because they would let a caller write a body and have laqi vouch
   * for it. A literal `null` body is a body; only `undefined` is absent.
   */
  applyGeneratedBody(params: {
    id: string
    response?: string
    body: unknown
    generation: unknown
    revision: string
    confirm?: boolean
  }): ProjectResult<{ revision: string; file: string }> {
    const located = this.locate(params.id, params.response)
    if (!located.ok) return located

    if (params.body === undefined) {
      return fail('a generated body is required: send the body together with its evidence')
    }
    const evidence = GenerationEvidenceSchema.safeParse(params.generation)
    if (!evidence.success) {
      const why = params.generation === undefined ? 'missing' : 'malformed'
      return fail(
        `the generation evidence is ${why}: send the evidence that came back with the body (${evidence.error.issues.map((i) => i.message).join('; ')})`,
      )
    }
    if (bodyHash(params.body) !== evidence.data.bodyHash) {
      return fail(
        'the body does not match the evidence: its hash is not evidence.bodyHash, so laqi will not vouch for it',
      )
    }

    const result = updateResponseInFile({
      root: this.root,
      bounds: this.bounds(),
      file: located.value.file,
      id: params.id,
      response: located.value.name,
      revision: params.revision,
      confirm: params.confirm,
      patch: { body: params.body, generation: evidence.data },
    })

    if (result.ok) return ok({ revision: result.revision, file: located.value.file })
    return result.conflict
      ? { ok: false, error: result.error, code: 'conflict', conflict: result.conflict }
      : fail(result.error)
  }

  /**
   * Replaces a response's schema, leaving the body and its evidence alone.
   *
   * Re-reading a source is not a decision about the body: the body stays
   * exactly as it was, still describing itself with the same evidence, and
   * whoever wants it regenerated asks for that separately and sees it happen.
   */
  refreshSchema(params: {
    id: string
    response?: string
    schema: unknown
    revision: string
  }): ProjectResult<{ revision: string; file: string }> {
    const located = this.locate(params.id, params.response)
    if (!located.ok) return located

    const result = updateResponseInFile({
      root: this.root,
      bounds: this.bounds(),
      file: located.value.file,
      id: params.id,
      response: located.value.name,
      revision: params.revision,
      patch: { schema: params.schema },
    })

    if (result.ok) return ok({ revision: result.revision, file: located.value.file })
    return result.conflict
      ? { ok: false, error: result.error, code: 'conflict', conflict: result.conflict }
      : fail(result.error)
  }

  /** The file and the resolved response name, or why neither exists. */
  private locate(id: string, responseName?: string): ProjectResult<{ file: string; name: string }> {
    const endpoint = this.load().byId.get(id)
    if (endpoint === undefined) return fail(this.unknownEndpoint(id), 'not-found')

    const name = responseName ?? endpoint.default
    if (!Object.hasOwn(endpoint.responses, name)) {
      return fail(
        undeclaredResponseMessage({ name, id, declared: Object.keys(endpoint.responses) }),
        'not-found',
      )
    }
    return ok({ file: endpoint.file, name })
  }

  /** The raw body of one response — what the generators derive shapes from. */
  getResponseBody(id: string, responseName?: string): ProjectResult<unknown> {
    const found = this.getResponse(id, responseName)
    return found.ok ? ok(found.value.body) : found
  }

  private unknownEndpoint(id: string): string {
    const ids = this.load().endpoints.map((e) => e.id)
    const hint =
      ids.length === 0 ? 'no endpoints are loaded' : `known ids: ${ids.slice(0, 12).join(', ')}`
    return `no endpoint with id ${JSON.stringify(id)} — ${hint}`
  }
}
