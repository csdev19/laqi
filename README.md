<picture>
  <source media="(prefers-color-scheme: light)" srcset="assets/brand/logo-light.png">
  <img src="assets/brand/logo.png" alt="laqi" width="320">
</picture>

⚡⚡ Laqi is a mock server to speed up frontend development ⚡⚡

> **Status: v2, released.** `laqi` on npm is this v2 — `2.0.0` replaced the
> unrelated 1.2.1 from 2022. See [Releasing](#releasing) for how a version
> gets cut.
>
> ```
> npx laqi        # or: bunx laqi
> ```

**Want to try it?** There is a [15-minute hands-on walkthrough](apps/documentation/src/content/docs/trying-v2.md)
covering everything: serving mocks, the four resolution layers, the web
panel, driving it from a coding agent over MCP, and the public URL.

**Want to see it used?** [`examples/todo-app`](examples/todo-app) is a
TanStack Start frontend built against laqi — todo list with pagination and
CRUD, a profile page, and a login flow. Run the two side by side and flip
responses in the panel while the app is open.

## Monorepo layout

```
packages/schema   — Zod schemas: config, endpoint, response, scenarios, state
packages/config   — the TypeScript compiler settings every package extends
packages/core     — loading mocks from disk, route table, resolution, state store
packages/server   — the Hono app that actually serves mock responses
packages/editor   — the web control panel (React + Vite), served at /__laqi
packages/mcp      — the MCP server, for coding agents
packages/generate — types from data and data from types (quicktype, seeded generation)
packages/tui      — the terminal screens the CLI prints (start banner, goodbye report)
packages/tokens   — the color and font tokens shared by the panel and the site
apps/cli          — the `laqi` CLI: start (the default), init, mcp, migrate
apps/site         — the public site, laqi.dev (Astro)
apps/documentation — the internal docs (Astro + Starlight); never deployed
examples/todo-app — a TanStack Start frontend built against laqi
```

## Running it

From inside a project that has mock files (see below):

```
npx laqi
```

Starting a project from nothing? `npx laqi init` scaffolds `./laqi/` with an
example mock API and scenarios first (`npx laqi init --help` lists the
options, including `--from openapi`).

`init` creates `POST /auth/login`, `GET /todos`, `POST /todos` and
`GET /todos/:id`, so after `npx laqi init` and then `npx laqi` these answer:

```
curl http://127.0.0.1:8000/todos
curl http://127.0.0.1:8000/todos/1
```

To run the working tree instead of the published version — which is what you
want while developing laqi itself — build it from this repo and use the
binary it produces:

```
bun install
bun run build
node <path-to-this-repo>/apps/cli/dist/index.mjs
```

`bun run build` builds the panel first and bundles it into the CLI, so the
binary is self-contained and runs on plain Node 20+ with no Bun involved.

Either way that starts a server on `http://127.0.0.1:8000`, serving whatever
is declared under `./laqi/` or `./laqi.json` in your current directory, and
watches for changes to reload automatically. The web panel is at
`http://127.0.0.1:8000/__laqi`.

During development on laqi itself, `bun dev` runs everything from source:
the CLI against `examples/todo-app/laqi` (restarting when its source or a
workspace package changes), the panel in `vite build --watch` so the
`dist/` the CLI serves on `http://127.0.0.1:8000/__laqi` is never stale
(reload the page after a change), and the example app on :3000. No build
step in the loop, one panel URL.

When iterating on the panel itself and a reload per change is too slow,
`bun run dev:hmr --filter=@laqi/editor` serves it with HMR on
`http://localhost:5173/__laqi/`, proxying the control plane to the CLI on
:8000, which must already be running.

Useful flags:

```
  --port <number>      port to listen on          (default 8000)
  --host <address>     address to bind            (default 127.0.0.1)
  --dir <path>         mocks folder               (default laqi)
  --file <path>        single mock file           (default laqi.json)
  --help                show usage
```

Configuration can also live in a `laqi.config.json` file at your project
root, with the same keys (`port`, `host`, `dir`, `file`), plus these, which
have no flag:

- `cors` — `"*"` (the default) or a list of allowed origins. Outside share
  mode the default really is `*`; `--share` never uses it (see below).
- `density` (`regular` or `compact`) and `showDescriptions` — panel
  preferences.
- `schemaSources.root` — the folder, relative to the project root, that
  laqi may read a schema source from when it generates from your own code.
  It bounds reads only; it never lets laqi write there. Default `.`.
- `mcp.modules` — the allowlist of project modules the MCP server may
  execute, each entry a `{ "file", "exportName", "side" }` object. It is
  empty by default, so an agent cannot run any of your code until you list
  it here by hand; an agent has no tool that edits it. The panel asks a
  person instead of reading this list.

### Migrating from v1

If you have an old `mock.config.json` / `mock-data/` project, run:

```
npx laqi migrate --dry-run
```

to preview the converted `laqi.json`, or drop `--dry-run` to write it.

## Mock file format

Mocks live either in a `laqi/` folder (any number of `*.json` files,
nested folders allowed) or in a single `laqi.json` file — the folder wins if
both exist. Each file is a JSON object whose keys are `"METHOD /path"`:

```json
{
  "GET /users": {
    "default": "ok",
    "responses": {
      "ok": { "status": 200, "body": [{ "id": 1, "name": "Ada" }] },
      "empty": { "status": 200, "body": [] },
      "error": { "status": 500, "body": { "message": "boom" } }
    }
  },
  "GET /users/:id": {
    "default": "found",
    "responses": {
      "found": { "status": 200, "body": { "id": 1, "name": "Ada" } },
      "missing": { "status": 404 }
    }
  }
}
```

- `default` picks which named response is served when nothing else says
  otherwise.
- Each response can set `status`, `body`, `delay` (ms), and `headers`.
- `:param` segments in a path are dynamic, matched by Hono's router.

A special `scenarios.json` file (at the top of the `laqi/` folder) maps a
scenario name to a set of endpoint → response-name overrides, so you can
flip several endpoints at once:

```json
{
  "checkout-broken": {
    "GET /cart": "empty",
    "POST /checkout": "error"
  }
}
```

## How a response gets picked

For every request, laqi resolves which named response to serve by checking
four layers, in this order — the first one that applies wins:

1. **header** — an explicit `X-Laqi-Response: <name>` (or
   `X-Laqi-Scenario: <name>`) request header. Doesn't persist anything.
2. **state** — a per-endpoint override, written to `.laqi/state.json` via
   the control plane API below (the web panel and the MCP server both write
   there).
3. **scenario** — the currently active scenario from `scenarios.json`, if
   one is set in state.
4. **default** — the endpoint's own `default` response. Always available,
   so a fresh project with no state always has something to serve.

Every response carries an `X-Laqi-Resolved: <name> (<layer>)` header so you
can always see which layer decided it.

## The control panel

`/__laqi` is a local web panel over the same API described below. It is the
fastest way to do the frequent thing — flip which response an endpoint serves —
without touching a file or restarting anything.

- **One click per flip.** Every response is a visible chip on its endpoint's
  row; clicking one makes it live. Clicking the file's own default again
  removes the override rather than writing an identical one.
- **The list says what you changed.** Rows overridden by you tint magenta,
  rows moved by a scenario tint violet, and each row names the layer that
  decided it — the same four words the `X-Laqi-Resolved` header uses.
- **A live request log** sits beside the list, never behind a tab. Requests
  that matched no route get the loudest row in the pane, because "why is my
  mock not answering?" is the most common confusion. Clicking a row jumps to
  the endpoint that served it.
- **`⌘K`** reaches any endpoint/response pair by name: `orders boom` flips
  `POST /orders` to its `boom` response without touching the mouse.
- **Endpoint detail** edits the definition itself — status, delay, body,
  response names — and writes it back to the file it came from. It also hands
  you a ready-made `curl` carrying `X-Laqi-Response`.

The panel is served only when laqi is listening on loopback. With
`--host 0.0.0.0` neither the panel nor the API is mounted.

## Control plane API

Alongside the mocks, `laqi` serves a small HTTP + SSE API under `/__laqi`,
local-only by default:

```
GET    /__laqi/api/endpoints          list loaded endpoints
POST   /__laqi/api/endpoints          create one
PUT    /__laqi/api/endpoints/:id      update one (:id is URL-encoded, e.g. "GET /users")
DELETE /__laqi/api/endpoints/:id      delete one
GET    /__laqi/api/state              read the active overrides + scenario
PUT    /__laqi/api/state              flip them
GET    /__laqi/api/scenarios          read scenarios.json (read-only — edit the file to author one)
GET    /__laqi/api/status             what's being watched, endpoint count, load errors
GET    /__laqi/events                 live SSE stream: request | endpoints-changed | error
```

Type and data generation adds the routes below. `:name` is a response name
within the endpoint `:id`.

```
GET    /__laqi/api/generate/languages                              the languages types can be exported in
GET    /__laqi/api/endpoints/:id/types                             types for a response (?response=<name>&lang=<language>)
POST   /__laqi/api/schema/import                                   read a schema source into a schema snapshot
POST   /__laqi/api/schema/preview                                  generate a body and its evidence from a snapshot, saving nothing
POST   /__laqi/api/schema/export                                   print types from a snapshot
GET    /__laqi/api/schema/capabilities                             which inputs can be imported and which export targets exist
POST   /__laqi/api/schema/module/prepare                           name a project module to run; returns a token
POST   /__laqi/api/schema/module/confirm                           redeem that token to read the approved module
POST   /__laqi/api/endpoints/:id/responses/:name/regenerate        regenerate a response body from its stored schema
PUT    /__laqi/api/endpoints/:id/responses/:name/body              write a generated body together with its evidence
GET    /__laqi/api/endpoints/:id/responses/:name/revision          the response's current revision
GET    /__laqi/api/endpoints/:id/responses/:name/model             a TypeScript model drafted from the response
PUT    /__laqi/api/endpoints/:id/responses/:name/schema            replace the response's stored schema with a snapshot
POST   /__laqi/api/endpoints/:id/responses/:name/schema/refresh    re-read the schema's source and replace the stored schema (body untouched)
```

Every write goes through the same file it would if you'd hand-edited it,
and reloads immediately — no restart, no waiting on the file watcher. This
API has no authentication yet; it's withheld automatically unless `--host`
is left at its loopback default. The web panel above consumes it, and so
does the MCP server described below.

The SSE stream carries every request the mock server answers, including the
ones that matched no route (`endpointId` is `null` on those, and they carry
no resolution because nothing resolved them).

## Sharing it publicly

`localhost` is not reachable from a physical phone, from Expo Go on mobile
data, or from a teammate on another network — which is the problem that
started this rewrite. `laqi --share` opens a public URL to your mocks:

```
laqi --share
```

It needs [`cloudflared`](https://github.com/cloudflare/cloudflared) (no
account, no login). If it is missing and you are at a terminal, laqi asks
`cloudflared is required for --share. Install it now? [Y/n]` and, on yes,
installs it:

- macOS: `brew install cloudflared` (only if `brew` exists).
- Windows: `winget install --id Cloudflare.cloudflared`.
- Linux: no `sudo`. laqi downloads the official release binary from
  `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-<amd64|arm64>`
  to `~/.cache/laqi/bin/cloudflared` (or `$XDG_CACHE_HOME/laqi/bin/cloudflared`)
  and uses it from there on later runs.

On no, or when the install fails, laqi prints the command for your platform and
exits with code 1. When stdin or stdout is not a terminal (CI, an agent over
MCP) it never asks and never installs: it prints the command and fails. Once
the tunnel opens, laqi prints the URL, a bearer token, and a ready-to-paste
`curl`.

**What goes through the tunnel is only the mocks.** The panel and the control
plane live on a second, local-only listener — they are not protected behind
the tunnel, they are not on it at all, and every `/__laqi` path answers 404
through the public URL. Someone having your mock URL can never mean they can
rewrite your mock files.

The rest of what shared mode turns on:

- **A bearer token is required.** Every request without
  `Authorization: Bearer <token>` gets 401. `--share --public` turns that off
  and says loudly that it did.
- **CORS is never `*`.** Only origins declared in `laqi.config.json` as
  `"cors": ["https://your.app"]` are allowed. With the default config no
  browser origin is allowed at all — `curl` and React Native do not send
  `Origin`, so they are unaffected.
- **Rate limiting**, per caller and overall.

```
  --share              open a public URL to the mocks
  --public             with --share: no token. Anyone with the URL can read
                       your mocks.
  --share-port <n>     local port the tunnel points at (default: port + 1)
```

## Set up with a coding agent

Paste this prompt into your coding agent from the project you want to mock.
It makes the agent review laqi's source before it adds anything to your
project, and it stops for your approval after that review.

```text
Set up laqi in this project. laqi is a local mock API server for frontend
work, published on npm as `laqi`. Do the steps in order, and stop where I
tell you to.

1. Review before adding anything. Clone https://github.com/csdev19/laqi into
   a new temporary folder outside this project. Do not install or run
   anything from the clone. Read packages/mcp, apps/cli, and the package.json
   files at the root, in packages/mcp and in apps/cli. Report to me: any
   install scripts (preinstall, install, postinstall, prepare), any code that
   runs commands or evaluates code, any network calls and where they go, and
   any dependency you cannot account for. Also download the published package
   with `npm pack laqi --ignore-scripts` into a separate, empty folder and
   check its package.json for install scripts, because `npx laqi` runs that
   package, not the clone. Then wait for my answer before step 2.

2. Only after I approve, add laqi's MCP server to this project's MCP config.
   In Claude Code, add this to `.mcp.json` at the project root, merged with
   any existing `mcpServers` entries, and replace `<your-project>` with the
   absolute path of this project:

   {
     "mcpServers": {
       "laqi": {
         "command": "npx",
         "args": ["laqi", "mcp"],
         "cwd": "<your-project>"
       }
     }
   }

   If this project is a mobile or desktop app, ask which platform and device or
   simulator it targets before you start the server. For a physical device on
   the same Wi-Fi, the address table at https://laqi.dev/docs/native-clients/
   says to start laqi with `laqi --host 0.0.0.0` in place of `npx laqi`. My
   answer naming that device counts as my asking for that `--host`. Use the
   table's address instead of 127.0.0.1 in the app's base URL. `--share` still
   needs my explicit request.

   Next, run `npx laqi init`. It creates a starter `laqi/` folder with an
   example mock API. Start the mock server with `npx laqi` in the background,
   so it keeps running. By default it listens on
   http://127.0.0.1:8000, and its control panel is at
   http://127.0.0.1:8000/__laqi. Do not pass `--share` or a non-loopback
   `--host` unless I ask. `--share` opens a public URL to the mocks through
   cloudflared, and `--host` with an address other than 127.0.0.1 makes them
   reachable from your network.

3. Delete the temporary clone, and confirm that you did.

Then tell me which laqi MCP tools you can now see, and every file you changed
in this project.
```

## Using it from a coding agent (MCP)

`laqi mcp` runs an MCP server over stdio, so an agent building a screen can
create the endpoints it needs, flip responses, and activate scenarios without
you opening a file.

Point your agent at the project directory — the server operates on the mock
files there, so it works whether or not `laqi` is currently running.

```json
{
  "mcpServers": {
    "laqi": {
      "command": "npx",
      "args": ["laqi", "mcp"],
      "cwd": "<your-project>"
    }
  }
}
```

In Claude Code this goes in `.mcp.json` at your project root; Cursor uses
the same shape. Whenever you're developing laqi itself, point `command` at
the built binary instead (`node`, with the path to `dist/index.mjs` and
`mcp` as args).

Tools: `list_endpoints`, `get_state`, `set_response`, `set_scenario`,
`reset_state`, `create_endpoint`, `scaffold_responses`, `update_endpoint`,
`delete_endpoint`, `import_openapi`, `get_languages`, `get_types`,
`generate_data`, `regenerate_response`, `apply_generated_body`,
`refresh_schema`.

`import_openapi` turns an OpenAPI 3.x document into mocks, generating example
bodies from the schemas. It takes JSON (convert YAML first), never overwrites
an existing endpoint unless you ask, and reports whatever it skipped and why
rather than failing the whole import.

## Generate types and data

The panel closes the loop around the data model in both directions:

- **Data → types.** Every endpoint detail has a _Copy types_ button with a
  language dropdown — TypeScript, Zod, Swift, Kotlin, Dart, Python, Go and
  twenty more. Types are derived from the live response body on demand, so
  they can never go stale.
- **Model → data.** Paste a TypeScript interface (a dirty real-world one is
  fine — `extends`, `Pick`, imports from libraries that are not present) and
  laqi generates realistic seeded data from it: `email` fields get emails,
  `createdAt` gets dates, ids are sequential. _Regenerate_ on any response
  re-randomises the values from the shape the data already has.

The same two operations are MCP tools (`get_types`, `generate_data`), so an
agent can do the whole thing: paste the model from the backend discussion,
mount the mock, hand you the types.

Nothing is ever persisted except ordinary mock JSON — generated data lands in
your `laqi/` files through the same write path as the editor, and models are
never stored (types come from the data, not from a saved schema).

## Why that name?

The name is composed of 2 Quechua words [llul**LA**](https://es.glosbe.com/quz/es/llulla) (meaning false) and [chas**Q**u**I**](https://es.glosbe.com/qu/es/chaski) (referring to a messenger) that together I give the meaning of "false-messenger" (l**L**ull**A** + chas**Q**u**I** = **LAQI**) for being a server that returns simulated or false information. Also that in English sounds like the word **"lucky"** 😃😃.

More on the name in [the docs](apps/documentation/src/content/docs/the-name.md).

## Contributors

- Cristian Sotomayor [@csdev19](https://github.com/csdev19) - Creator

## Releasing

Releases are cut by [release-please](https://github.com/googleapis/release-please)
and published by GitHub Actions. Nobody publishes from a laptop.

1. Merge normal PRs into `main` with Conventional Commit titles.
2. release-please maintains a rolling **release PR** that accumulates the
   changelog and recomputes the version. Read it.
3. **Merging that release PR is the act of releasing.** It bumps
   `apps/cli/package.json`, writes `CHANGELOG.md`, and pushes a `v*` tag.
4. The tag triggers `release-npm.yml`, which builds and publishes.

**`2.0.0` shipped on 2026-09-02**, replacing the 2022 v1 for every
`npx laqi` user. The manifest had seeded `1.2.1` (the last version actually
published) so release-please computed forward from there, and the commit
that adopted this pipeline (`df765c9`) was a `feat!` — which is how the
first release PR proposed `2.0.0`. Every release since is an ordinary
merge of the rolling release PR. Do not merge one before meaning it.

**The npm page is not this file.** npm renders whichever README the tarball
carries, and it is a snapshot per version — changing this file never updates
the package page. The published README is
[`apps/cli/README.md`](apps/cli/README.md), committed and written for someone
who just ran `npm install laqi`; this one is for contributors. A README-only
change also needs a `fix:`/`feat:` commit to ride along with, because `docs:`
is hidden in the release-please config and cuts no version.

The dist-tag is derived from the version: anything with a `-` goes to its
prerelease tag, anything else to `latest`. See
[ADR-0010](apps/documentation/src/content/docs/decisions/0010-release-and-npm.md).

To rehearse the pipeline without publishing, run **Publish to npm** from the
Actions tab with `dry_run` checked.

### Setup, once

Two secrets in the repository's `production` environment:

| Secret                 | What                                                  | Why                                                                   |
| ---------------------- | ----------------------------------------------------- | --------------------------------------------------------------------- |
| `RELEASE_PLEASE_TOKEN` | Fine-grained PAT, Contents + Pull requests read/write | A tag pushed by the default `GITHUB_TOKEN` does not trigger workflows |
| `NPM_TOKEN`            | npm granular token, read/write on `laqi` only         | Publishing                                                            |
