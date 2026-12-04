import {
  undeclaredResponseMessage,
  type LaqiEvent,
  type LoadedEndpoint,
  type LoadError,
} from '@laqi/core'
import {
  EndpointSchema,
  GenerationEvidenceSchema,
  isHttpMethod,
  RESERVED_PREFIX,
  StateSchema,
  type Diagnostic,
  type GenerationEvidence,
  type HttpMethod,
  type LaqiState,
  type SchemaSnapshot,
  type Scenarios,
} from '@laqi/schema'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'

/**
 * Everything the control plane needs from the process that hosts it. Each
 * task in this plan adds the fields its routes need — this type only
 * becomes the complete contract at the end of Task 8.
 */
/** Why a write failed, to pick the right status. */
export type WriteFailure = 'invalid' | 'conflict' | 'not-found'

const STATUS: Record<WriteFailure, 400 | 404 | 409> = {
  invalid: 400,
  conflict: 409,
  'not-found': 404,
}

/** Only builds a readable message carrying the path of the failed field. */
function issuesToMessage(issues: readonly { path: PropertyKey[]; message: string }[]): string {
  return issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(': ')).join('; ')
}

export type ControlPlaneRuntime = {
  getEndpoints: () => LoadedEndpoint[]
  getState: () => LaqiState
  setState: (state: LaqiState) => void
  getScenarios: () => Scenarios
  getStatus: () => {
    watching: string
    /** Where a schema source may be read from, relative to the project root. */
    schemaSourceRoot?: string
    endpointCount: number
    address: string
    errors: LoadError[]
    /** `null` when --share is not active. */
    share?: { url: string | null; token: string | null; exposed: string } | null
  }
  createEndpoint: (input: {
    method: HttpMethod
    path: string
    description?: string
    default: string
    responses: Record<string, unknown>
  }) => { ok: true; id: string } | { ok: false; error: string; code?: WriteFailure }
  updateEndpoint: (
    id: string,
    definition: { description?: string; default: string; responses: Record<string, unknown> },
  ) => { ok: true } | { ok: false; error: string; code?: WriteFailure }
  deleteEndpoint: (id: string) => { ok: true } | { ok: false; error: string; code?: WriteFailure }
  subscribe: (listener: (event: LaqiEvent) => void) => () => void
  getLanguages: () => Promise<{ name: string; displayName: string }[]>
  getTypes: (
    id: string,
    options: { response?: string; lang?: string },
  ) => Promise<
    | {
        ok: true
        code: string
        language: string
        /**
         * Where the printed types came from. A schema states what the
         * response may contain; a body is one sample, and what was inferred
         * from it is a guess. The panel says which, always.
         */
        origin: 'schema' | 'body'
        /**
         * The root declaration the code defines. A caller that wants to turn
         * these types into a model has to say which of them is the response,
         * and it cannot tell from the text.
         */
        typeName: string
        diagnostics?: Diagnostic[]
      }
    | { ok: false; error: string; code: WriteFailure }
  >
  importSchema: (input: { source: unknown; allowLoss?: boolean }) => Promise<
    | {
        ok: true
        snapshot: SchemaSnapshot
        /** Every declaration the source offered, so a caller that named none is told which was picked. */
        candidates: string[]
      }
    | { ok: false; error: string; code: WriteFailure; diagnostics?: Diagnostic[] }
  >
  previewBody: (input: {
    snapshot: unknown
    seed?: number
    arrayLength?: number
  }) => Promise<
    | { ok: true; body: unknown; evidence: GenerationEvidence; diagnostics: Diagnostic[] }
    | { ok: false; error: string; code: WriteFailure; diagnostics?: Diagnostic[] }
  >
  /**
   * Generates from the response's STORED schema. Writes nothing: the caller
   * looks at what came back and decides, and `revision` is what it hands to
   * `applyGeneratedBody` when it does.
   */
  regenerateResponse: (
    id: string,
    response: string | undefined,
    options: { seed?: number; arrayLength?: number },
  ) => Promise<
    | {
        ok: true
        body: unknown
        evidence: GenerationEvidence
        diagnostics: Diagnostic[]
        revision: string
      }
    | { ok: false; error: string; code: WriteFailure }
  >
  applyGeneratedBody: (
    id: string,
    response: string | undefined,
    input: { body: unknown; evidence: unknown; revision: string; confirm?: boolean },
  ) =>
    | { ok: true; revision: string }
    | {
        ok: false
        error: string
        code: WriteFailure
        conflict?: { reason: string; revision: string }
      }
  /** A stored schema, printed into a target, with what that target lost. */
  exportSchema: (input: {
    snapshot: unknown
    target?: string
  }) => Promise<
    | { ok: true; code: string; language: string; diagnostics: Diagnostic[] }
    | { ok: false; error: string; code: WriteFailure; diagnostics?: Diagnostic[] }
  >
  /** What this build actually serves, so a caller does not offer what errors. */
  getCapabilities: () => Promise<{ inputs: string[]; exports: { targets: string[] } }>
  /**
   * Resolves and digests a project module, and issues a token. Executes
   * nothing: the panel shows what came back and asks, and only then confirms.
   */
  prepareModule: (input: {
    file: string
    exportName: string
    side: 'input' | 'output'
  }) =>
    | { ok: true; token: string; resolvedPath: string; exportName: string; side: string }
    | { ok: false; error: string; code: WriteFailure }
  /** Spends a token and runs the import it stands for. */
  confirmModule: (input: {
    token: string
    allowLoss?: boolean
  }) => Promise<
    | { ok: true; snapshot: SchemaSnapshot; candidates: string[] }
    | { ok: false; error: string; code: WriteFailure; diagnostics?: Diagnostic[] }
  >
  /**
   * The revision of one response, without generating anything.
   *
   * Refreshing a schema needs a revision but has no reason to produce a
   * body, and making the panel regenerate first to learn one would mean
   * every refresh silently burned a generation.
   */
  getResponseRevision: (
    id: string,
    response: string | undefined,
  ) => { ok: true; revision: string } | { ok: false; error: string; code: WriteFailure }
  /**
   * The body as a TypeScript model, in the body's own key order, for a person
   * to accept or fix. Not the export route: that one prints through
   * quicktype, which alphabetises, and a model's order becomes every
   * generated body's order.
   */
  draftModel: (
    id: string,
    response: string | undefined,
  ) => Promise<
    | { ok: true; source: string; typeName: string }
    | { ok: false; error: string; code: WriteFailure }
  >
  /**
   * Stores a schema the caller already has. Never touches the body.
   *
   * Separate from `refreshResponseSchema`, which re-reads a source file: this
   * one is for a schema that came from somewhere else entirely — a model the
   * person just wrote, or one laqi drafted from the body and they approved.
   */
  setResponseSchema: (
    id: string,
    response: string | undefined,
    input: { snapshot: unknown; revision: string },
  ) =>
    | { ok: true; revision: string }
    | {
        ok: false
        error: string
        code: WriteFailure
        conflict?: { reason: string; revision: string }
      }
  /** Re-reads the source and replaces the schema. Never touches the body. */
  refreshResponseSchema: (
    id: string,
    response: string | undefined,
    input: { revision: string; allowLoss?: boolean },
  ) => Promise<
    | { ok: true; snapshot: SchemaSnapshot; revision: string }
    | {
        ok: false
        error: string
        code: WriteFailure
        diagnostics?: Diagnostic[]
        conflict?: { reason: string; revision: string }
      }
  >
}

const ImportRequestSchema = z.object({
  source: z.looseObject({ kind: z.string().min(1) }),
  allowLoss: z.boolean().optional(),
})

const PreviewRequestSchema = z.object({
  snapshot: z.unknown(),
  seed: z.number().int().optional(),
  arrayLength: z.number().int().optional(),
})

const RegenerateRequestSchema = z.object({
  seed: z.number().int().optional(),
  arrayLength: z.number().int().optional(),
})

// `z.unknown()` alone makes a key optional, so the body needs a refinement to
// be required. `null` is a body; only an absent key is refused.
const ApplyBodyRequestSchema = z.object({
  body: z.unknown().refine((body) => body !== undefined, 'body is required'),
  evidence: GenerationEvidenceSchema,
  revision: z.string().min(1),
  confirm: z.boolean().optional(),
})

const ExportRequestSchema = z.object({
  snapshot: z.unknown(),
  target: z.string().min(1).optional(),
})

const PrepareModuleRequestSchema = z.object({
  file: z.string().min(1),
  exportName: z.string().min(1),
  side: z.enum(['input', 'output']).default('output'),
})

const ConfirmModuleRequestSchema = z.object({
  token: z.string().min(1),
  allowLoss: z.boolean().optional(),
})

const SetSchemaRequestSchema = z.object({
  snapshot: z.unknown(),
  revision: z.string().min(1),
})

const RefreshSchemaRequestSchema = z.object({
  revision: z.string().min(1),
  allowLoss: z.boolean().optional(),
})

export function createControlPlaneApp(runtime: ControlPlaneRuntime): Hono {
  const app = new Hono()

  // A POST with Content-Type: text/plain is a CORS "simple request" — a
  // browser sends it WITHOUT preflight — and c.req.json() parses it anyway
  // without looking at the declared content-type. Without this, any tab
  // open on another site could silently write to the developer's project.
  // No Origin header (curl, same-origin fetch) passes just the same: only
  // a cross-origin browser always sends Origin.
  app.use('*', async (c, next) => {
    const origin = c.req.header('Origin')
    const isWriteMethod = ['POST', 'PUT', 'DELETE'].includes(c.req.method)

    if (isWriteMethod && origin) {
      let allowed = false
      try {
        const parsed = new URL(origin)
        allowed =
          parsed.protocol === 'http:' &&
          ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
      } catch {
        allowed = false
      }
      if (!allowed) {
        return c.json({ error: 'laqi-control-plane', message: 'cross-origin write rejected' }, 403)
      }
    }

    await next()
  })

  app.get('/api/endpoints', (c) => c.json(runtime.getEndpoints()))

  /**
   * The stored state minus whatever no longer resolves: an override for an
   * endpoint or response that is gone, a scenario that is no longer
   * declared. state.json lives outside git (ADR-0004), so a branch switch
   * or a deleted endpoint leaves such entries behind. They can never be
   * served, so they are not reported, and a client never sends them back.
   * The file itself is left alone until the next write: an endpoint missing
   * because its file is half-saved comes back with its override intact.
   */
  const liveState = (state: LaqiState): LaqiState => {
    const byId = new Map(runtime.getEndpoints().map((endpoint) => [endpoint.id, endpoint]))
    const overrides = Object.fromEntries(
      Object.entries(state.overrides).filter(([id, response]) => {
        const endpoint = byId.get(id)
        return endpoint !== undefined && Object.hasOwn(endpoint.responses, response)
      }),
    )
    const scenario =
      state.scenario !== null && Object.hasOwn(runtime.getScenarios(), state.scenario)
        ? state.scenario
        : null
    return { scenario, overrides }
  }

  app.get('/api/state', (c) => c.json(liveState(runtime.getState())))

  app.put('/api/state', async (c) => {
    let raw: unknown
    try {
      raw = await c.req.json()
    } catch {
      return c.json({ error: 'laqi-control-plane', message: 'body is not valid JSON' }, 400)
    }

    const parsed = StateSchema.safeParse(raw)
    if (!parsed.success) {
      return c.json(
        {
          error: 'laqi-control-plane',
          message: parsed.error.issues.map((i) => i.message).join('; '),
        },
        400,
      )
    }

    // A client may send back an entry it read before it stopped resolving
    // (an open panel tab, a script holding the old state). Rejecting the
    // whole write for it blocked every flip until state.json was cleared by
    // hand. What was already stored and no longer resolves is dropped here;
    // only what the caller is newly asking for is validated below.
    const stored = runtime.getState()
    const live = liveState(stored)
    const overrides = Object.fromEntries(
      Object.entries(parsed.data.overrides).filter(
        ([id, response]) => stored.overrides[id] !== response || live.overrides[id] === response,
      ),
    )
    const scenario =
      parsed.data.scenario !== null &&
      parsed.data.scenario === stored.scenario &&
      live.scenario === null
        ? null
        : parsed.data.scenario
    const next: LaqiState = { scenario, overrides }

    // StateSchema only checks shape — `scenario` is `string | null` and
    // `overrides` is `Record<string, string>`, so any name passes the parse.
    // Without this, a typo'd scenario (or an override naming an endpoint
    // that was never loaded) gets a 200 and is stored, and the caller
    // believes it is active while every request quietly falls through to
    // its default. `Project.setScenario`/`setResponse` already reject these
    // the same way; this mirrors that here so both writers of state.json
    // agree on what's valid.
    if (next.scenario !== null) {
      const scenarios = runtime.getScenarios()
      if (!Object.hasOwn(scenarios, next.scenario)) {
        const available = Object.keys(scenarios)
        return c.json(
          {
            error: 'laqi-control-plane',
            message:
              available.length === 0
                ? 'no scenarios are declared — add a scenarios.json next to your mocks'
                : `unknown scenario ${JSON.stringify(next.scenario)}. Available: ${available.join(', ')}`,
          },
          400,
        )
      }
    }

    const endpointsById = new Map(runtime.getEndpoints().map((endpoint) => [endpoint.id, endpoint]))
    for (const [id, response] of Object.entries(next.overrides)) {
      const endpoint = endpointsById.get(id)
      if (endpoint === undefined) {
        const ids = [...endpointsById.keys()]
        return c.json(
          {
            error: 'laqi-control-plane',
            message:
              ids.length === 0
                ? `no endpoints are loaded — cannot override ${JSON.stringify(id)}`
                : `no endpoint with id ${JSON.stringify(id)} — known ids: ${ids.slice(0, 12).join(', ')}`,
          },
          400,
        )
      }
      if (!Object.hasOwn(endpoint.responses, response)) {
        return c.json(
          {
            error: 'laqi-control-plane',
            message: undeclaredResponseMessage({
              name: response,
              id,
              declared: Object.keys(endpoint.responses),
            }),
          },
          400,
        )
      }
    }

    runtime.setState(next)
    return c.json(next)
  })

  app.get('/api/scenarios', (c) => c.json(runtime.getScenarios()))

  app.get('/api/status', (c) => c.json(runtime.getStatus()))

  app.post('/api/endpoints', async (c) => {
    let raw: unknown
    try {
      raw = await c.req.json()
    } catch {
      return c.json({ error: 'laqi-control-plane', message: 'body is not valid JSON' }, 400)
    }

    if (typeof raw !== 'object' || raw === null) {
      return c.json({ error: 'laqi-control-plane', message: 'body must be an object' }, 400)
    }
    const input = raw as Record<string, unknown>

    if (typeof input.method !== 'string' || !isHttpMethod(input.method.toUpperCase())) {
      return c.json(
        { error: 'laqi-control-plane', message: `unknown method ${JSON.stringify(input.method)}` },
        400,
      )
    }
    if (typeof input.path !== 'string' || !input.path.startsWith('/')) {
      return c.json({ error: 'laqi-control-plane', message: 'path must start with "/"' }, 400)
    }
    if (input.path === RESERVED_PREFIX || input.path.startsWith(`${RESERVED_PREFIX}/`)) {
      return c.json(
        {
          error: 'laqi-control-plane',
          message: `${RESERVED_PREFIX} is reserved by the laqi control panel and cannot be mocked`,
        },
        400,
      )
    }

    const definition = EndpointSchema.safeParse({
      description: input.description,
      default: input.default,
      responses: input.responses,
    })
    if (!definition.success) {
      return c.json(
        {
          error: 'laqi-control-plane',
          message: definition.error.issues.map((i) => i.message).join('; '),
        },
        400,
      )
    }

    const result = runtime.createEndpoint({
      method: input.method.toUpperCase() as HttpMethod,
      path: input.path,
      description: definition.data.description,
      default: definition.data.default,
      responses: definition.data.responses,
    })

    if (!result.ok) {
      // 409 only when it truly clashes with something. A malformed path
      // that Project rejects is a 400: it doesn't conflict with anything,
      // and a client that treats 409 as "already exists" would get confused.
      return c.json(
        { error: 'laqi-control-plane', message: result.error },
        STATUS[result.code ?? 'conflict'],
      )
    }

    return c.json({ id: result.id }, 201)
  })

  app.put('/api/endpoints/:id', async (c) => {
    // No decodeURIComponent: Hono already decodes the param. Decoding it
    // again breaks any id with a literal '%' — encodeURIComponent sends it
    // as %25, Hono returns it as '%', and the second decode throws
    // URIError, i.e. a 500 instead of editing the endpoint.
    const id = c.req.param('id')

    let raw: unknown
    try {
      raw = await c.req.json()
    } catch {
      return c.json({ error: 'laqi-control-plane', message: 'body is not valid JSON' }, 400)
    }

    const definition = EndpointSchema.safeParse(raw)
    if (!definition.success) {
      return c.json(
        {
          error: 'laqi-control-plane',
          message: definition.error.issues.map((i) => i.message).join('; '),
        },
        400,
      )
    }

    const result = runtime.updateEndpoint(id, definition.data)
    if (!result.ok) {
      return c.json(
        { error: 'laqi-control-plane', message: result.error },
        STATUS[result.code ?? 'not-found'],
      )
    }

    return c.json({ ok: true })
  })

  app.delete('/api/endpoints/:id', (c) => {
    // See the comment on PUT: Hono already decoded it.
    const id = c.req.param('id')
    const result = runtime.deleteEndpoint(id)

    if (!result.ok) {
      return c.json(
        { error: 'laqi-control-plane', message: result.error },
        STATUS[result.code ?? 'not-found'],
      )
    }

    return c.body(null, 204)
  })

  app.get('/events', (c) =>
    streamSSE(c, async (stream) => {
      // No busy-loop: the generator just waits on this promise, which
      // resolves the exact moment the client disconnects. There used to be
      // a `while (!closed) await stream.sleep(30)`, which woke a timer
      // 33 times per second per connection just to check a flag.
      const disconnected = new Promise<void>((resolve) => {
        stream.onAbort(() => resolve())
      })

      const unsubscribe = runtime.subscribe((event) => {
        void stream.writeSSE({ event: event.type, data: JSON.stringify(event) })
      })

      try {
        await disconnected
      } finally {
        unsubscribe()
      }
    }),
  )

  app.get('/api/generate/languages', async (c) => c.json(await runtime.getLanguages()))

  app.get('/api/endpoints/:id/types', async (c) => {
    const id = c.req.param('id') // Hono already decoded the param — no extra decode.
    const result = await runtime.getTypes(id, {
      response: c.req.query('response'),
      lang: c.req.query('lang'),
    })
    if (!result.ok) {
      return c.json({ error: 'laqi-control-plane', message: result.error }, STATUS[result.code])
    }
    return c.json({
      code: result.code,
      language: result.language,
      origin: result.origin,
      typeName: result.typeName,
      ...(result.diagnostics === undefined ? {} : { diagnostics: result.diagnostics }),
    })
  })

  /**
   * Reads a JSON body, or says so. Every route below needs the same three
   * lines, and a missing one is a 500 nobody can act on.
   */
  const readJson = async (c: {
    req: { json: () => Promise<unknown> }
  }): Promise<{ ok: true; value: unknown } | { ok: false }> => {
    try {
      return { ok: true, value: await c.req.json() }
    } catch {
      return { ok: false }
    }
  }

  /**
   * A refusal the caller can act on. Diagnostics mean laqi understood the
   * request and refuses what it says (422); no diagnostics means it could
   * not read the request at all (the code's own status).
   */
  const refusal = (result: {
    error: string
    code: WriteFailure
    diagnostics?: Diagnostic[]
    conflict?: { reason: string; revision: string }
  }) =>
    ({
      payload: {
        error: 'laqi-control-plane',
        message: result.error,
        ...(result.diagnostics === undefined ? {} : { diagnostics: result.diagnostics }),
        ...(result.conflict === undefined
          ? {}
          : { reason: result.conflict.reason, revision: result.conflict.revision }),
      },
      status:
        result.diagnostics !== undefined && result.code === 'invalid' ? 422 : STATUS[result.code],
    }) as const

  app.post('/api/schema/import', async (c) => {
    const raw = await readJson(c)
    if (!raw.ok) {
      return c.json({ error: 'laqi-control-plane', message: 'body is not valid JSON' }, 400)
    }

    const parsed = ImportRequestSchema.safeParse(raw.value)
    if (!parsed.success) {
      return c.json(
        { error: 'laqi-control-plane', message: issuesToMessage(parsed.error.issues) },
        400,
      )
    }

    const result = await runtime.importSchema(parsed.data)
    if (!result.ok) {
      const { payload, status } = refusal(result)
      return c.json(payload, status)
    }
    return c.json({ snapshot: result.snapshot, candidates: result.candidates })
  })

  app.post('/api/schema/preview', async (c) => {
    const raw = await readJson(c)
    if (!raw.ok) {
      return c.json({ error: 'laqi-control-plane', message: 'body is not valid JSON' }, 400)
    }

    const parsed = PreviewRequestSchema.safeParse(raw.value)
    if (!parsed.success) {
      return c.json(
        { error: 'laqi-control-plane', message: issuesToMessage(parsed.error.issues) },
        400,
      )
    }

    const result = await runtime.previewBody(parsed.data)
    if (!result.ok) {
      const { payload, status } = refusal(result)
      return c.json(payload, status)
    }
    return c.json({ body: result.body, evidence: result.evidence, diagnostics: result.diagnostics })
  })

  app.post('/api/endpoints/:id/responses/:name/regenerate', async (c) => {
    const raw = await readJson(c)
    // An empty body is a legitimate regenerate: no seed, no length, defaults.
    const parsed = RegenerateRequestSchema.safeParse(raw.ok ? (raw.value ?? {}) : {})
    if (!parsed.success) {
      return c.json(
        { error: 'laqi-control-plane', message: issuesToMessage(parsed.error.issues) },
        400,
      )
    }

    const result = await runtime.regenerateResponse(
      c.req.param('id'),
      c.req.param('name'),
      parsed.data,
    )
    if (!result.ok) {
      const { payload, status } = refusal(result)
      return c.json(payload, status)
    }
    return c.json({
      body: result.body,
      evidence: result.evidence,
      diagnostics: result.diagnostics,
      revision: result.revision,
    })
  })

  app.put('/api/endpoints/:id/responses/:name/body', async (c) => {
    const raw = await readJson(c)
    if (!raw.ok) {
      return c.json({ error: 'laqi-control-plane', message: 'body is not valid JSON' }, 400)
    }

    const parsed = ApplyBodyRequestSchema.safeParse(raw.value)
    if (!parsed.success) {
      return c.json(
        { error: 'laqi-control-plane', message: issuesToMessage(parsed.error.issues) },
        400,
      )
    }

    const result = runtime.applyGeneratedBody(c.req.param('id'), c.req.param('name'), parsed.data)
    if (!result.ok) {
      const { payload, status } = refusal(result)
      return c.json(payload, status)
    }
    return c.json({ revision: result.revision })
  })

  app.post('/api/schema/export', async (c) => {
    const raw = await readJson(c)
    if (!raw.ok) {
      return c.json({ error: 'laqi-control-plane', message: 'body is not valid JSON' }, 400)
    }

    const parsed = ExportRequestSchema.safeParse(raw.value)
    if (!parsed.success) {
      return c.json(
        { error: 'laqi-control-plane', message: issuesToMessage(parsed.error.issues) },
        400,
      )
    }

    const result = await runtime.exportSchema(parsed.data)
    if (!result.ok) {
      const { payload, status } = refusal(result)
      return c.json(payload, status)
    }
    return c.json({
      code: result.code,
      language: result.language,
      diagnostics: result.diagnostics,
      origin: 'schema',
    })
  })

  app.get('/api/schema/capabilities', async (c) => c.json(await runtime.getCapabilities()))

  app.post('/api/schema/module/prepare', async (c) => {
    const raw = await readJson(c)
    if (!raw.ok) {
      return c.json({ error: 'laqi-control-plane', message: 'body is not valid JSON' }, 400)
    }

    const parsed = PrepareModuleRequestSchema.safeParse(raw.value)
    if (!parsed.success) {
      return c.json(
        { error: 'laqi-control-plane', message: issuesToMessage(parsed.error.issues) },
        400,
      )
    }

    const result = runtime.prepareModule(parsed.data)
    if (!result.ok) {
      const { payload, status } = refusal(result)
      return c.json(payload, status)
    }
    return c.json({
      token: result.token,
      resolvedPath: result.resolvedPath,
      exportName: result.exportName,
      side: result.side,
    })
  })

  app.post('/api/schema/module/confirm', async (c) => {
    const raw = await readJson(c)
    if (!raw.ok) {
      return c.json({ error: 'laqi-control-plane', message: 'body is not valid JSON' }, 400)
    }

    // Only the token. A `confirmed: true` beside it is not approval and is
    // not read: approval is something laqi handed out, not something a
    // caller can assert about itself.
    const parsed = ConfirmModuleRequestSchema.safeParse(raw.value)
    if (!parsed.success) {
      return c.json(
        { error: 'laqi-control-plane', message: issuesToMessage(parsed.error.issues) },
        400,
      )
    }

    const result = await runtime.confirmModule(parsed.data)
    if (!result.ok) {
      const { payload, status } = refusal(result)
      return c.json(payload, status)
    }
    return c.json({ snapshot: result.snapshot, candidates: result.candidates })
  })

  app.get('/api/endpoints/:id/responses/:name/revision', (c) => {
    const result = runtime.getResponseRevision(c.req.param('id'), c.req.param('name'))
    if (!result.ok) {
      const { payload, status } = refusal(result)
      return c.json(payload, status)
    }
    return c.json({ revision: result.revision })
  })

  app.get('/api/endpoints/:id/responses/:name/model', async (c) => {
    const result = await runtime.draftModel(c.req.param('id'), c.req.param('name'))
    if (!result.ok) {
      const { payload, status } = refusal(result)
      return c.json(payload, status)
    }
    return c.json({ source: result.source, typeName: result.typeName })
  })

  app.put('/api/endpoints/:id/responses/:name/schema', async (c) => {
    const raw = await readJson(c)
    if (!raw.ok) {
      return c.json({ error: 'laqi-control-plane', message: 'body is not valid JSON' }, 400)
    }

    const parsed = SetSchemaRequestSchema.safeParse(raw.value)
    if (!parsed.success) {
      return c.json(
        { error: 'laqi-control-plane', message: issuesToMessage(parsed.error.issues) },
        400,
      )
    }

    const result = runtime.setResponseSchema(c.req.param('id'), c.req.param('name'), parsed.data)
    if (!result.ok) {
      const { payload, status } = refusal(result)
      return c.json(payload, status)
    }
    return c.json({ revision: result.revision })
  })

  app.post('/api/endpoints/:id/responses/:name/schema/refresh', async (c) => {
    const raw = await readJson(c)
    if (!raw.ok) {
      return c.json({ error: 'laqi-control-plane', message: 'body is not valid JSON' }, 400)
    }

    const parsed = RefreshSchemaRequestSchema.safeParse(raw.value)
    if (!parsed.success) {
      return c.json(
        { error: 'laqi-control-plane', message: issuesToMessage(parsed.error.issues) },
        400,
      )
    }

    const result = await runtime.refreshResponseSchema(
      c.req.param('id'),
      c.req.param('name'),
      parsed.data,
    )
    if (!result.ok) {
      const { payload, status } = refusal(result)
      return c.json(payload, status)
    }
    return c.json({ snapshot: result.snapshot, revision: result.revision })
  })

  // Insertion point for future routes: they go HERE, before this
  // catch-all — never after.
  app.all('*', (c) =>
    c.json({ error: 'laqi-control-plane', message: 'no matching route', path: c.req.path }, 404),
  )

  return app
}
