/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Endpoint, LaqiState, Scenarios, Status } from './types'

const putState = vi.fn()
const createEndpoint = vi.fn()
const updateEndpoint = vi.fn()
const deleteEndpoint = vi.fn()
const importSchema = vi.fn()
const previewBody = vi.fn()

let endpoints: Endpoint[]
let state: LaqiState
let scenarios: Scenarios
let status: Status

vi.mock('./api', async () => {
  const actual = await vi.importActual<typeof import('./api')>('./api')
  return {
    ...actual,
    api: {
      getEndpoints: () => Promise.resolve(endpoints),
      getState: () => Promise.resolve(state),
      getScenarios: () => Promise.resolve(scenarios),
      getStatus: () => Promise.resolve(status),
      putState: (next: LaqiState) => {
        putState(next)
        state = next
        return Promise.resolve(next)
      },
      createEndpoint,
      updateEndpoint,
      deleteEndpoint,
      getLanguages: () => Promise.resolve([{ name: 'typescript', displayName: 'TypeScript' }]),
      getTypes: () => Promise.resolve({ code: '', language: 'typescript' }),
      importSchema,
      previewBody,
    },
  }
})

// Imported after the mock, not at the top: a static import of a mocked
// module hoists the factory above the consts it closes over.
const { ApiError } = await import('./api')
const { App } = await import('./App')

function endpoint(partial: Partial<Endpoint> & Pick<Endpoint, 'id' | 'method' | 'path'>): Endpoint {
  return {
    default: 'ok',
    responses: { ok: { status: 200, body: { a: 1 } }, boom: { status: 500 } },
    file: 'laqi/api.json',
    line: 2,
    ...partial,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  // The detail pane's endpoint lives in the URL, and jsdom keeps one window
  // for the whole file: a detail a test opened would still be open in the next.
  window.history.replaceState(null, '', '/__laqi')
  endpoints = [
    endpoint({ id: 'GET /users', method: 'GET', path: '/users', description: 'the people' }),
    endpoint({ id: 'POST /orders', method: 'POST', path: '/orders' }),
  ]
  state = { scenario: null, overrides: {} }
  scenarios = { 'checkout-broken': { 'POST /orders': 'boom' } }
  status = { watching: 'laqi', endpointCount: 2, address: '127.0.0.1:8000', errors: [] }
})

afterEach(cleanup)

/** Waits for the first render with data already loaded. */
async function renderApp() {
  render(<App />)
  await screen.findByText('/users')
}

function rowFor(path: string): HTMLElement {
  const button = screen.getByRole('button', { name: path })
  const row = button.closest('.endpoint-row')
  if (!row) throw new Error(`no row for ${path}`)
  return row as HTMLElement
}

describe('endpoint list', () => {
  it('lists every endpoint with its method, path and description', async () => {
    await renderApp()
    expect(screen.getByText('/orders')).toBeTruthy()
    expect(screen.getByText('the people')).toBeTruthy()
    expect(within(rowFor('/users')).getByText('GET')).toBeTruthy()
  })

  it('shows every response as its own chip, so a flip is one click', async () => {
    await renderApp()
    const row = rowFor('/users')
    expect(within(row).getByRole('button', { name: /^ok/ })).toBeTruthy()
    expect(within(row).getByRole('button', { name: /^boom/ })).toBeTruthy()
  })

  it('marks the live chip as pressed and the others as not', async () => {
    await renderApp()
    const row = rowFor('/users')
    expect(within(row).getByRole('button', { name: /^ok/ }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    expect(within(row).getByRole('button', { name: /^boom/ }).getAttribute('aria-pressed')).toBe(
      'false',
    )
  })

  it('reads layer "default" on an untouched row', async () => {
    await renderApp()
    expect(within(rowFor('/users')).getByText('Live · default')).toBeTruthy()
  })
})

describe('flipping a response', () => {
  it('writes an override and repaints the row as state', async () => {
    await renderApp()
    fireEvent.click(within(rowFor('/users')).getByRole('button', { name: /^boom/ }))

    await waitFor(() => expect(putState).toHaveBeenCalled())
    expect(putState.mock.calls[0]![0]).toEqual({
      scenario: null,
      overrides: { 'GET /users': 'boom' },
    })
    await waitFor(() => expect(within(rowFor('/users')).getByText('Live · state')).toBeTruthy())
  })

  it('removes the override when the file default is clicked back', async () => {
    state = { scenario: null, overrides: { 'GET /users': 'boom' } }
    await renderApp()

    fireEvent.click(within(rowFor('/users')).getByRole('button', { name: /^ok/ }))

    await waitFor(() => expect(putState).toHaveBeenCalled())
    expect(putState.mock.calls[0]![0]).toEqual({ scenario: null, overrides: {} })
  })

  it('counts overridden endpoints in the header', async () => {
    await renderApp()
    fireEvent.click(within(rowFor('/users')).getByRole('button', { name: /^boom/ }))
    await waitFor(() => {
      const overridden = document.querySelector('.fact-value.is-overridden')
      expect(overridden?.textContent).toBe('1')
    })
  })
})

describe('scenarios', () => {
  it('activates a scenario and moves the endpoints it covers', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: /checkout-broken/ }))

    await waitFor(() =>
      expect(putState).toHaveBeenCalledWith({ scenario: 'checkout-broken', overrides: {} }),
    )
    await waitFor(() => expect(within(rowFor('/orders')).getByText('Live · scenario')).toBeTruthy())
  })

  it('deactivates it when clicked again', async () => {
    state = { scenario: 'checkout-broken', overrides: {} }
    await renderApp()

    fireEvent.click(screen.getByRole('button', { name: /checkout-broken/ }))
    await waitFor(() => expect(putState).toHaveBeenCalledWith({ scenario: null, overrides: {} }))
  })

  it('shows how many endpoints a scenario touches before you click it', async () => {
    await renderApp()
    expect(screen.getByRole('button', { name: /checkout-broken/ }).textContent).toContain('1')
  })

  it('hides Reset all until something is dirty, then clears both layers', async () => {
    await renderApp()
    expect(screen.queryByRole('button', { name: 'Reset all to default' })).toBeNull()

    fireEvent.click(within(rowFor('/users')).getByRole('button', { name: /^boom/ }))
    const reset = await screen.findByRole('button', { name: 'Reset all to default' })

    fireEvent.click(reset)
    await waitFor(() =>
      expect(putState).toHaveBeenLastCalledWith({ scenario: null, overrides: {} }),
    )
  })

  it('lets a per-endpoint override beat the active scenario', async () => {
    state = { scenario: 'checkout-broken', overrides: { 'POST /orders': 'ok' } }
    await renderApp()
    expect(within(rowFor('/orders')).getByText('Live · state')).toBeTruthy()
  })
})

describe('filter', () => {
  it('narrows the list and updates the count', async () => {
    await renderApp()
    fireEvent.change(screen.getByLabelText('filter'), { target: { value: 'orders' } })

    expect(screen.queryByText('/users')).toBeNull()
    expect(screen.getByText('1 shown')).toBeTruthy()
  })

  it('says so when nothing matches instead of showing a blank pane', async () => {
    await renderApp()
    fireEvent.change(screen.getByLabelText('filter'), { target: { value: 'zzz' } })
    expect(screen.getByText(/No endpoint matches/)).toBeTruthy()
  })
})

describe('command palette', () => {
  it('opens with ctrl+K and flips the chosen response on enter', async () => {
    await renderApp()
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })

    const input = await screen.findByLabelText('command')
    fireEvent.change(input, { target: { value: 'orders boom' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() =>
      expect(putState).toHaveBeenCalledWith({
        scenario: null,
        overrides: { 'POST /orders': 'boom' },
      }),
    )
    expect(screen.queryByLabelText('command')).toBeNull()
  })

  it('closes on escape without touching state', async () => {
    await renderApp()
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    await screen.findByLabelText('command')

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByLabelText('command')).toBeNull())
    expect(putState).not.toHaveBeenCalled()
  })

  it('marks an already-live option so you do not flip what is already flipped', async () => {
    await renderApp()
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    fireEvent.change(await screen.findByLabelText('command'), { target: { value: 'users ok' } })

    expect(screen.getByText('live')).toBeTruthy()
  })
})

describe('creating an endpoint', () => {
  it('posts the definition and opens the new endpoint', async () => {
    createEndpoint.mockResolvedValue({ id: 'GET /health' })
    await renderApp()

    fireEvent.click(screen.getByRole('button', { name: '+ New endpoint' }))
    fireEvent.change(screen.getByLabelText('path'), { target: { value: '/health' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() =>
      expect(createEndpoint).toHaveBeenCalledWith({
        method: 'GET',
        path: '/health',
        default: 'ok',
        responses: { ok: { status: 200, body: {} } },
      }),
    )
  })

  it('refuses a path that does not start with a slash, and says so', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: '+ New endpoint' }))
    fireEvent.change(screen.getByLabelText('path'), { target: { value: 'health' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    expect(screen.getByRole('alert').textContent).toContain('/health')
    expect(createEndpoint).not.toHaveBeenCalled()
  })

  it('shows the server error next to the form, not in a toast', async () => {
    createEndpoint.mockRejectedValue(new Error('"GET /users" already exists in laqi/api.json'))
    await renderApp()

    fireEvent.click(screen.getByRole('button', { name: '+ New endpoint' }))
    fireEvent.change(screen.getByLabelText('path'), { target: { value: '/users' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/already exists/)).toBeTruthy()
  })

  /**
   * The two calls the model flow makes, set up together: importing says what
   * the source is, previewing says what a body from it looks like.
   */
  function mockModel(options: {
    name?: string
    candidates?: string[]
    preview?: unknown
    diagnostics?: {
      code: string
      kind: string
      severity: string
      message: string
      pointer: string
    }[]
  }) {
    const name = options.name ?? 'Todo'
    const diagnostics = options.diagnostics ?? []
    importSchema.mockResolvedValue({
      snapshot: {
        name,
        document: { $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object' },
        source: { kind: 'typescript-paste' },
        diagnostics,
      },
      candidates: options.candidates ?? [name],
    })
    previewBody.mockResolvedValue({
      body: options.preview ?? [{ id: 1, title: 'Generated' }],
      evidence: { seed: 1, options: { arrayLength: 3 }, bodyHash: 'a'.repeat(64) },
      diagnostics,
    })
  }

  /** Fills the model form and submits it. */
  function createFromModel(source: string, path: string, typeName?: string) {
    fireEvent.click(screen.getByRole('button', { name: '+ New endpoint' }))
    fireEvent.click(screen.getByRole('button', { name: /from a model/i }))
    fireEvent.change(screen.getByLabelText('model'), { target: { value: source } })
    if (typeName !== undefined) {
      fireEvent.change(screen.getByLabelText('type'), { target: { value: typeName } })
    }
    fireEvent.change(screen.getByLabelText('path'), { target: { value: path } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  }

  it('creates an endpoint from a pasted model, with the preview and its provenance', async () => {
    mockModel({})
    createEndpoint.mockResolvedValue({ id: 'GET /todos' })
    await renderApp()

    createFromModel('export interface Todo { id: number; title: string }', '/todos')

    await waitFor(() => expect(createEndpoint).toHaveBeenCalled())
    const [written] = createEndpoint.mock.calls[0]!
    expect(written.responses.ok.body).toEqual([{ id: 1, title: 'Generated' }])
    // The schema and the evidence are written beside the body, not derived
    // later: without them the response cannot be regenerated or refreshed.
    expect(written.responses.ok.schema).toMatchObject({ name: 'Todo' })
    expect(written.responses.ok.generation).toMatchObject({ seed: 1 })
  })

  // Which declaration the parser chose is the difference between mocking an
  // order and mocking the string 'viewer', and the preview alone does not
  // say. The panel reports it, and names what else it could have used.
  it('says which type it generated from, and what the alternatives were', async () => {
    mockModel({ name: 'Role', candidates: ['Role', 'User', 'Project'], preview: { id: 1 } })
    createEndpoint.mockResolvedValue({ id: 'GET /projects' })
    await renderApp()

    createFromModel('export type Role = 1', '/projects')

    const said = await screen.findByText(/generated from Role/)
    expect(said.textContent).toContain('User, Project')
  })

  // A model with one declaration leaves the parser no choice, and saying
  // "generated from Invoice" about it reads as a complaint about a model
  // that is perfectly fine.
  it('says nothing when the model declares only the type it used', async () => {
    mockModel({ name: 'Invoice', candidates: ['Invoice'], preview: { id: 1 } })
    createEndpoint.mockResolvedValue({ id: 'GET /invoices' })
    await renderApp()

    createFromModel('export interface Invoice { id: string }', '/invoices')

    await waitFor(() => expect(createEndpoint).toHaveBeenCalled())
    expect(screen.queryByText(/generated from/)).toBeNull()
  })

  // Naming the type is saying which one you want; repeating it back is noise.
  it('says nothing when the developer named the type themselves', async () => {
    mockModel({ name: 'Project', candidates: ['Role', 'User', 'Project'], preview: { id: 1 } })
    createEndpoint.mockResolvedValue({ id: 'GET /projects' })
    await renderApp()

    createFromModel('export type Role = 1', '/projects', 'Project')

    await waitFor(() => expect(createEndpoint).toHaveBeenCalled())
    expect(screen.queryByText(/generated from/)).toBeNull()
  })

  it('passes the named type through to the import', async () => {
    mockModel({ name: 'Project', preview: { id: 1 } })
    createEndpoint.mockResolvedValue({ id: 'GET /projects' })
    await renderApp()

    createFromModel('export type Role = 1', '/projects', 'Project')

    await waitFor(() =>
      expect(importSchema).toHaveBeenCalledWith(
        { kind: 'typescript-paste', source: 'export type Role = 1', typeName: 'Project' },
        { allowLoss: false },
      ),
    )
  })

  it('shows generation warnings after creating from a model', async () => {
    mockModel({
      diagnostics: [
        {
          code: 'loss.index-signature',
          kind: 'loss',
          severity: 'warning',
          message: 'dropped an index signature on Todo',
          pointer: '',
        },
      ],
    })
    createEndpoint.mockResolvedValue({ id: 'GET /todos' })
    await renderApp()

    createFromModel('export interface Todo { id: number; title: string }', '/todos')

    expect(await screen.findByText(/dropped an index signature/)).toBeTruthy()
  })

  it('shows no warning region when the import had nothing to report', async () => {
    mockModel({})
    createEndpoint.mockResolvedValue({ id: 'GET /todos' })
    await renderApp()

    createFromModel('export interface Todo { id: number; title: string }', '/todos')

    await waitFor(() => expect(createEndpoint).toHaveBeenCalled())
    expect(screen.queryByRole('status', { name: /warning/i })).toBeNull()
  })

  // Strict is the default, and it has to be answerable: the person sees what
  // would be approximated and decides, rather than reading "generation
  // failed" about a model that laqi could have imported.
  it('lists what a refused import would approximate, and imports it once accepted', async () => {
    const refusal = new ApiError('this import would lose information: dropped run()', 422, [
      {
        code: 'loss.function',
        kind: 'loss',
        severity: 'warning',
        message: 'dropped run(), which JSON Schema cannot describe',
        pointer: '/properties/run',
      },
    ])
    importSchema.mockRejectedValueOnce(refusal)
    createEndpoint.mockResolvedValue({ id: 'GET /jobs' })
    await renderApp()

    createFromModel('export interface Job { id: number; run: () => void }', '/jobs')

    expect(
      await screen.findByText(/dropped run\(\), which JSON Schema cannot describe/),
    ).toBeTruthy()
    expect(createEndpoint).not.toHaveBeenCalled()

    mockModel({ name: 'Job', preview: { id: 1 } })
    fireEvent.click(screen.getByRole('button', { name: /accept approximation/i }))

    await waitFor(() => expect(createEndpoint).toHaveBeenCalled())
    expect(importSchema).toHaveBeenLastCalledWith(expect.anything(), { allowLoss: true })
  })

  it('shows the generation error inline and does not create', async () => {
    importSchema.mockRejectedValue(new Error('no interface or type alias found'))
    await renderApp()

    createFromModel('const x = 1', '/todos')

    expect(await screen.findByText(/no interface or type alias/)).toBeTruthy()
  })
})

describe('endpoint detail', () => {
  it('opens from the path and goes back on escape', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: '/users' }))

    expect(await screen.findByLabelText('response body')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByLabelText('response body')).toBeNull())
  })

  it('offers a curl that teaches the header layer', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: '/users' }))

    expect(await screen.findByText(/X-Laqi-Response: ok/)).toBeTruthy()
    expect(screen.getByText(/127\.0\.0\.1:8000\/users/)).toBeTruthy()
  })

  it('names the file the endpoint came from', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: '/users' }))
    expect(await screen.findByText('laqi/api.json:2')).toBeTruthy()
  })

  it('saves an edited body back to the file', async () => {
    updateEndpoint.mockResolvedValue({ ok: true })
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: '/users' }))

    const body = await screen.findByLabelText('response body')
    fireEvent.change(body, { target: { value: '{"a": 2}' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save to file' }))

    await waitFor(() =>
      expect(updateEndpoint).toHaveBeenCalledWith('GET /users', {
        description: 'the people',
        default: 'ok',
        responses: { ok: { status: 200, body: { a: 2 } }, boom: { status: 500 } },
      }),
    )
  })

  it('blocks the save while the body is not valid JSON', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: '/users' }))

    const body = await screen.findByLabelText('response body')
    fireEvent.change(body, { target: { value: '{"a": ' } })

    expect(screen.getByRole('button', { name: 'Save to file' }).hasAttribute('disabled')).toBe(true)
  })

  it('deletes the endpoint and returns to the list', async () => {
    deleteEndpoint.mockResolvedValue(undefined)
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: '/users' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete endpoint' }))

    await waitFor(() => expect(deleteEndpoint).toHaveBeenCalledWith('GET /users'))
  })
})

/** jsdom traverses history asynchronously; the popstate lands a tick later. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('deep link', () => {
  it('puts the open endpoint in the URL, with its path readable', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: '/users' }))
    await screen.findByLabelText('response body')

    expect(window.location.pathname + window.location.search).toBe('/__laqi?endpoint=GET%20/users')
  })

  it('lands on the endpoint the URL names, as a reload or a shared link would', async () => {
    window.history.replaceState(null, '', '/__laqi?endpoint=POST%20/orders')
    render(<App />)

    expect(await screen.findByLabelText('response body')).toBeTruthy()
    expect(screen.getByText('/orders')).toBeTruthy()
    expect(screen.queryByLabelText('filter')).toBeNull()
  })

  it('falls back to the list when the URL names an endpoint the project does not have', async () => {
    window.history.replaceState(null, '', '/__laqi?endpoint=GET%20/nowhere')
    await renderApp()

    expect(screen.getByLabelText('filter')).toBeTruthy()
    expect(screen.queryByLabelText('response body')).toBeNull()
  })

  it('keeps the list keys working when the URL names an endpoint that does not exist', async () => {
    window.history.replaceState(null, '', '/__laqi?endpoint=GET%20/nowhere')
    await renderApp()

    fireEvent.keyDown(window, { key: 'p' })

    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy()
  })

  it("returns to the list on the browser's Back", async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: '/users' }))
    await screen.findByLabelText('response body')

    window.history.back()
    await settle()

    await waitFor(() => expect(screen.queryByLabelText('response body')).toBeNull())
    expect(window.location.search).toBe('')

    window.history.forward()
    await settle()
    expect(await screen.findByLabelText('response body')).toBeTruthy()
  })

  it('drops the endpoint from the URL when the panel goes back by itself', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: '/users' }))
    fireEvent.click(await screen.findByRole('button', { name: /Endpoints \(esc\)/ }))

    await waitFor(() => expect(screen.queryByLabelText('response body')).toBeNull())
    expect(window.location.pathname + window.location.search).toBe('/__laqi')
  })

  it('adds no history entry when jumping to the endpoint already open', async () => {
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: '/users' }))
    await screen.findByLabelText('response body')
    const length = window.history.length

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    fireEvent.change(await screen.findByLabelText('command'), { target: { value: 'users' } })
    fireEvent.keyDown(screen.getByLabelText('command'), { key: 'Enter', ctrlKey: true })

    await waitFor(() => expect(screen.queryByLabelText('command')).toBeNull())
    expect(putState).not.toHaveBeenCalled()
    expect(window.history.length).toBe(length)
  })
})

describe('load failures', () => {
  it('shows the parse error inline and says the rest is still served', async () => {
    status = {
      ...status,
      errors: [
        { file: 'laqi/api.json', line: 7, col: 3, message: 'a trailing comma after "boom"' },
      ],
    }
    await renderApp()

    expect(screen.getByText('laqi/api.json:7:3')).toBeTruthy()
    expect(screen.getByText(/a trailing comma/)).toBeTruthy()
    expect(screen.getByText(/rest of the mocks are still being served/)).toBeTruthy()
  })

  it('never lets the endpoint count lie about a failed file', async () => {
    status = { ...status, errors: [{ file: 'laqi/broken.json', message: 'bad' }] }
    await renderApp()
    expect(screen.getByText('2 (+1 file failed)')).toBeTruthy()
  })
})

describe('fresh project', () => {
  it('shows a paste target naming the watched folder', async () => {
    endpoints = []
    status = { ...status, endpointCount: 0 }
    render(<App />)

    const empty = (await screen.findByText('No endpoints loaded')).closest('.empty')!
    // Names the watched folder, not a generic one: it's a target to paste into.
    expect(within(empty as HTMLElement).getByText('laqi')).toBeTruthy()
    expect(within(empty as HTMLElement).getByText('Copy example file')).toBeTruthy()
  })
})
