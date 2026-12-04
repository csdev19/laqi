import type { Diagnostic } from '@laqi/schema'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, type EndpointDefinition } from './api'
import { CommandPalette } from './components/CommandPalette'
import { CreateEndpointRow, type CreateInput } from './components/CreateEndpointRow'
import { EndpointDetail } from './components/EndpointDetail'
import { EndpointRow } from './components/EndpointRow'
import { ErrorBand } from './components/ErrorBand'
import { FreshProject } from './components/FreshProject'
import { Header } from './components/Header'
import { RequestLog } from './components/RequestLog'
import { ScenarioStrip } from './components/ScenarioStrip'
import { ShareBand } from './components/ShareBand'
import { WarningBand } from './components/WarningBand'
import { useEndpointLocation } from './hooks/useEndpointLocation'
import { useEvents } from './hooks/useEvents'
import { appendLog, toLogEntry } from './log'
import { isDirty, overriddenCount, overridesAfterChipClick } from './resolve'
import { filterEndpoints } from './search'
import type { Endpoint, LaqiState, LogEntry, Scenarios, Status } from './types'

const EMPTY_STATE: LaqiState = { scenario: null, overrides: {} }

export function App() {
  const [endpoints, setEndpoints] = useState<Endpoint[]>([])
  const [state, setState] = useState<LaqiState>(EMPTY_STATE)
  const [scenarios, setScenarios] = useState<Scenarios>({})
  const [status, setStatus] = useState<Status | null>(null)
  const [loaded, setLoaded] = useState(false)

  const [log, setLog] = useState<LogEntry[]>([])
  const [paused, setPaused] = useState(false)
  const seq = useRef(0)

  const [filter, setFilter] = useState('')
  // Lives in the URL, not in memory: see useEndpointLocation.
  const [detailId, setDetailId] = useEndpointLocation()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [creating, setCreating] = useState(false)

  const [fatal, setFatal] = useState<string | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])
  /**
   * A model refused because importing it would say less than the source
   * does. Held rather than shown as a plain error, because the person can
   * still say yes: the row renders the diagnostics and offers to import
   * anyway. Strict stays the default; accepting is a visible act.
   */
  const [lossRefusal, setLossRefusal] = useState<{
    message: string
    diagnostics: Diagnostic[]
  } | null>(null)

  const filterRef = useRef<HTMLInputElement>(null)

  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const refresh = useCallback(async () => {
    try {
      const [nextEndpoints, nextState, nextScenarios, nextStatus] = await Promise.all([
        api.getEndpoints(),
        api.getState(),
        api.getScenarios(),
        api.getStatus(),
      ])
      setEndpoints(nextEndpoints)
      setState(nextState)
      setScenarios(nextScenarios)
      setStatus(nextStatus)
      setFatal(null)
    } catch (error) {
      setFatal(error instanceof ApiError ? error.message : String(error))
    } finally {
      setLoaded(true)
    }
  }, [])

  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current !== null) clearTimeout(refreshTimer.current)
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null
      void refresh()
    }, 40)
  }, [refresh])

  useEffect(() => {
    void refresh()
    return () => {
      if (refreshTimer.current !== null) clearTimeout(refreshTimer.current)
    }
  }, [refresh])

  useEvents(
    useCallback(
      (event) => {
        if (event.type === 'request') {
          if (paused) return
          // The entry is built HERE, not inside the updater: EventSource
          // dispatches every frame that arrived together in the same tick,
          // and updaters run afterwards — both would read the same
          // seq.current and produce two rows with the same React key.
          const entry = toLogEntry(event, ++seq.current, new Date())
          setLog((previous) => appendLog(previous, entry))
          return
        }
        // Both a reload and a parse error change what needs to be shown: the
        // source of truth is still the server, not the event. This is
        // debounced because a single save emits an `endpoints-changed` plus
        // an `error` per broken file, and each one would fire four GETs
        // against the control plane.
        scheduleRefresh()
      },
      [paused, scheduleRefresh],
    ),
  )

  /**
   * Optimistic paint: same machine, zero latency — never a spinner. If the
   * PUT fails, state reverts to what it was and the server has the final
   * word.
   */
  const commitState = useCallback(async (next: LaqiState, previous: LaqiState) => {
    setState(next)
    try {
      setState(await api.putState(next))
    } catch (error) {
      setState(previous)
      setFatal(error instanceof ApiError ? error.message : String(error))
    }
  }, [])

  const flip = useCallback(
    (endpoint: Endpoint, response: string) => {
      const overrides = overridesAfterChipClick({ endpoint, state, scenarios, clicked: response })
      void commitState({ ...state, overrides }, state)
    },
    [state, scenarios, commitState],
  )

  const activateScenario = useCallback(
    (name: string | null) => void commitState({ ...state, scenario: name }, state),
    [state, commitState],
  )

  const resetAll = useCallback(() => void commitState(EMPTY_STATE, state), [state, commitState])

  const create = useCallback(
    async (input: CreateInput) => {
      setCreateError(null)
      try {
        const { id } = await api.createEndpoint({
          method: input.method,
          path: input.path,
          default: input.responseName,
          responses: {
            [input.responseName]: {
              status: input.status,
              body: input.body ?? {},
              // Kept beside the body it produced. A body cannot be turned
              // back into the rules that made it — JSON has no literal
              // unions, no absent optionals and no tuples — so the schema is
              // what makes regenerating faithful rather than a guess.
              ...(input.schema ? { schema: input.schema } : {}),
              ...(input.generation ? { generation: input.generation } : {}),
            },
          },
        })
        setCreating(false)
        await refresh()
        setDetailId(id)
      } catch (error) {
        setCreateError(error instanceof ApiError ? error.message : String(error))
      }
    },
    [refresh],
  )

  const createFromModel = useCallback(
    async (input: {
      method: string
      path: string
      model: string
      typeName: string | undefined
      responseName: string
      status: number
      /** Set by the row's accept-approximation control, never by default. */
      allowLoss?: boolean
    }) => {
      setCreateError(null)
      setWarnings([])
      setLossRefusal(null)
      try {
        const { snapshot, candidates } = await api.importSchema(
          {
            kind: 'typescript-paste',
            source: input.model,
            ...(input.typeName ? { typeName: input.typeName } : {}),
          },
          { allowLoss: input.allowLoss === true },
        )
        const preview = await api.previewBody(snapshot)
        const generationWarnings = snapshot.diagnostics.map((item) => item.message)
        const typeName = snapshot.name
        // `create()` closes the CreateEndpointRow and opens the new
        // endpoint's detail — the warnings state lives here, not there, so
        // it survives that transition instead of unmounting with the row.
        // Only when the parser had a choice and made it alone. Which
        // declaration was used is invisible in the body, and a file whose
        // first export is an alias silently mocks that alias — but a model
        // declaring one interface leaves nothing to choose, and saying
        // "generated from Invoice" about it reads as a complaint about a
        // model that is perfectly fine.
        const alternatives = (candidates ?? []).filter((name) => name !== typeName)
        const chose = typeName !== undefined && input.typeName === undefined
        setWarnings(
          chose && alternatives.length > 0
            ? [
                `generated from ${typeName} — the model also declares ${alternatives.join(', ')}`,
                ...generationWarnings,
              ]
            : generationWarnings,
        )
        await create({
          method: input.method,
          path: input.path,
          responseName: input.responseName,
          status: input.status,
          body: preview.body,
          schema: snapshot,
          generation: preview.evidence,
        })
      } catch (error) {
        // A strict-loss refusal is not a dead end: the diagnostics say what
        // would be approximated, and the row offers to accept them. Anything
        // else is an error the person can only read.
        if (error instanceof ApiError && error.diagnostics !== undefined) {
          setLossRefusal({ message: error.message, diagnostics: error.diagnostics })
          return
        }
        setCreateError(error instanceof ApiError ? error.message : String(error))
      }
    },
    [create],
  )

  /**
   * A module laqi has resolved and is waiting to be told to run, with the
   * token that says so. Held here rather than in the row because it survives
   * the row rerendering, and because the token is a permission — losing track
   * of one would mean asking the person again for something they answered.
   */
  const [pendingModule, setPendingModule] = useState<{
    token: string
    resolvedPath: string
    exportName: string
    side: string
    create: { method: string; path: string; responseName: string; status: number }
  } | null>(null)

  const prepareModule = useCallback(
    async (input: {
      method: string
      path: string
      file: string
      exportName: string
      side: 'input' | 'output'
      responseName: string
      status: number
    }) => {
      setCreateError(null)
      setWarnings([])
      setLossRefusal(null)
      setPendingModule(null)
      try {
        const prepared = await api.prepareModule({
          file: input.file,
          exportName: input.exportName,
          side: input.side,
        })
        setPendingModule({
          ...prepared,
          create: {
            method: input.method,
            path: input.path,
            responseName: input.responseName,
            status: input.status,
          },
        })
      } catch (error) {
        setCreateError(error instanceof ApiError ? error.message : String(error))
      }
    },
    [],
  )

  const confirmModule = useCallback(async () => {
    if (pendingModule === null) return
    // Spent either way: the token is single-use on the server, so keeping it
    // on screen would only offer a button that cannot work twice.
    setPendingModule(null)
    setCreateError(null)
    try {
      const { snapshot } = await api.confirmModule({ token: pendingModule.token })
      const preview = await api.previewBody(snapshot)
      setWarnings(snapshot.diagnostics.map((item) => item.message))
      await create({
        ...pendingModule.create,
        body: preview.body,
        schema: snapshot,
        generation: preview.evidence,
      })
    } catch (error) {
      if (error instanceof ApiError && error.diagnostics !== undefined) {
        setLossRefusal({ message: error.message, diagnostics: error.diagnostics })
        return
      }
      setCreateError(error instanceof ApiError ? error.message : String(error))
    }
  }, [create, pendingModule])

  const save = useCallback(
    async (id: string, definition: EndpointDefinition) => {
      setSaveError(null)
      try {
        await api.updateEndpoint(id, definition)
        await refresh()
      } catch (error) {
        setSaveError(error instanceof ApiError ? error.message : String(error))
      }
    },
    [refresh],
  )

  const remove = useCallback(
    async (id: string) => {
      setSaveError(null)
      try {
        await api.deleteEndpoint(id)
        setDetailId(null)
        await refresh()
      } catch (error) {
        setSaveError(error instanceof ApiError ? error.message : String(error))
      }
    },
    [refresh],
  )

  // esc always means "one level up", in a predictable order:
  // palette → create → detail.
  useEffect(() => {
    // An id in the URL that names no endpoint shows the list, so the list's
    // keys must keep working.
    const detailOpen = detailId !== null && endpoints.some((endpoint) => endpoint.id === detailId)
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen((open) => !open)
        return
      }

      if (event.key === 'Escape') {
        if (paletteOpen) setPaletteOpen(false)
        else if (creating) setCreating(false)
        else if (detailOpen || detailId) setDetailId(null)
        return
      }

      const target = event.target as HTMLElement | null
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable === true
      if (typing) return

      if (event.key === '/') {
        event.preventDefault()
        filterRef.current?.focus()
      } else if (event.key === 'p' && !detailOpen) {
        setPaused((current) => !current)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [paletteOpen, creating, detailId, endpoints])

  const detail = detailId ? endpoints.find((endpoint) => endpoint.id === detailId) : undefined
  const shown = filterEndpoints(endpoints, filter)
  const errors = status?.errors ?? []

  return (
    <div className="app">
      <Header
        status={status}
        endpointCount={endpoints.length}
        failedFiles={errors.filter((error) => error.kind !== 'lossy-number').length}
        overridden={overriddenCount({ endpoints, state, scenarios })}
        onOpenPalette={() => setPaletteOpen(true)}
      />

      {fatal ? (
        <div className="band band-error" role="alert">
          <div className="band-body">
            <div className="band-title mono">control plane</div>
            <div className="band-message">{fatal}</div>
          </div>
          <div className="band-actions">
            <button type="button" className="btn" onClick={() => void refresh()}>
              Retry
            </button>
          </div>
        </div>
      ) : null}

      {status?.share ? <ShareBand share={status.share} /> : null}

      {errors.length > 0 ? <ErrorBand errors={errors} onReload={() => void refresh()} /> : null}

      <WarningBand warnings={warnings} onDismiss={() => setWarnings([])} />

      <div className="panes">
        <main className="pane-endpoints">
          {detail ? (
            <EndpointDetail
              endpoint={detail}
              state={state}
              scenarios={scenarios}
              address={status?.address ?? 'localhost:8000'}
              saveError={saveError}
              onBack={() => setDetailId(null)}
              onFlip={flip}
              onSave={(id, definition) => void save(id, definition)}
              onDelete={(id) => void remove(id)}
            />
          ) : (
            <>
              <ScenarioStrip
                scenarios={scenarios}
                active={state.scenario}
                dirty={isDirty(state)}
                onActivate={activateScenario}
                onReset={resetAll}
              />

              <div className="filter-row">
                <input
                  ref={filterRef}
                  className="filter-input"
                  placeholder="filter by method, path, description or response name  (/)"
                  aria-label="filter"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                />
                <span className="micro filter-count">{shown.length} shown</span>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    setCreateError(null)
                    setCreating(true)
                  }}
                >
                  + New endpoint
                </button>
              </div>

              {creating ? (
                <CreateEndpointRow
                  error={createError}
                  lossRefusal={lossRefusal}
                  pendingModule={pendingModule}
                  schemaSourceRoot={status?.schemaSourceRoot}
                  onCreate={(input) => void create(input)}
                  onCreateFromModule={(input) => void prepareModule(input)}
                  onConfirmModule={() => void confirmModule()}
                  onCreateFromModel={(input) => void createFromModel(input)}
                  onCancel={() => setCreating(false)}
                />
              ) : null}

              <div className="endpoint-list">
                {endpoints.length === 0 && loaded && !fatal ? (
                  <FreshProject
                    watching={status?.watching ?? './laqi/'}
                    onCreate={() => setCreating(true)}
                  />
                ) : shown.length === 0 ? (
                  <div className="empty">
                    <p>
                      No endpoint matches <span className="mono">{filter}</span>.
                    </p>
                  </div>
                ) : (
                  shown.map((endpoint) => (
                    <EndpointRow
                      key={endpoint.id}
                      endpoint={endpoint}
                      state={state}
                      scenarios={scenarios}
                      showDescription
                      onFlip={flip}
                      onOpen={setDetailId}
                    />
                  ))
                )}
              </div>
            </>
          )}
        </main>

        <RequestLog
          entries={log}
          paused={paused}
          onTogglePause={() => setPaused((current) => !current)}
          onClear={() => setLog([])}
          onJump={setDetailId}
        />
      </div>

      {paletteOpen ? (
        <CommandPalette
          endpoints={endpoints}
          state={state}
          scenarios={scenarios}
          onFlip={flip}
          onOpen={setDetailId}
          onClose={() => setPaletteOpen(false)}
        />
      ) : null}
    </div>
  )
}
