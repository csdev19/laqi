---
title: Using laqi with AI agents
description: laqi ships an MCP server with sixteen tools, so an agent can mock, flip, and inspect an API without you opening a file.
---

`laqi mcp` runs a Model Context Protocol server over stdio. An agent
building a screen can create the endpoint it needs, flip a response, or
activate a scenario — the same actions the panel does, called directly,
with no file open and no terminal command explained to it first.

A typed tool call is a stronger interface for an agent than prose docs:
it arrives with a schema, gets validated before it runs, and never has
to be found and interpreted the way a paragraph of documentation does.
If your agent reads about laqi anywhere else, point it at `laqi mcp`
first — it can write mock files by hand, or it can call
`create_endpoint` and never get the shape wrong.

## Setup

Point your agent at the project directory — the server operates on the
mock files there, so it works whether or not `laqi` is currently
running as a server.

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

In Claude Code this goes in `.mcp.json` at your project root. Cursor
uses the same shape.

### Or paste a setup prompt

This prompt makes the agent review laqi's source before it adds anything
to your project, and it stops for your approval after that review.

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

## The sixteen tools

| Tool                   | What it does                                                                                                                                                                                             |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_endpoints`       | Every endpoint, its responses, and which one is live right now with the layer that decided it. Call this before `create_endpoint` so you extend a route instead of duplicating it.                       |
| `get_state`            | What is currently overridden and why — the active scenario, per-endpoint overrides, and which endpoints aren't on their file default.                                                                    |
| `set_response`         | Make an endpoint serve a specific named response right now, no file edit. Pass `null` to clear the override.                                                                                             |
| `set_scenario`         | Activate a named scenario, moving every endpoint it covers at once. Pass `null` to deactivate. Only one scenario is active at a time.                                                                    |
| `reset_state`          | Clear every override and deactivate the active scenario — back to file defaults, in one call.                                                                                                            |
| `create_endpoint`      | Add a new mock endpoint and write it to the project's mock files. Pair with `generate_data` for a realistic body instead of hand-written values.                                                         |
| `update_endpoint`      | Replace an existing endpoint's whole definition — add a response, edit a body, change the default.                                                                                                       |
| `delete_endpoint`      | Remove an endpoint and drop any override pointing at it.                                                                                                                                                 |
| `scaffold_responses`   | Add the responses an endpoint probably needs and does not have — the happy path plus the standard failures for its method and path shape. Only ever adds; existing bodies are untouched.                 |
| `import_openapi`       | Turn an OpenAPI 3.x document into mock endpoints in one call, generating example bodies from its schemas, instead of `create_endpoint` per route.                                                        |
| `get_types`            | Derive a data model from a live response body, in any supported language — see [Realistic data and types](/docs/data-generators/).                                                                       |
| `get_languages`        | List every export target with its native preset and the options it accepts.                                                                                                                              |
| `generate_data`        | Generate a realistic body from a pasted TypeScript model, or regenerate from an existing response's shape. Same seed, same output.                                                                       |
| `regenerate_response`  | Generate a fresh body from the JSON Schema a response already carries. Returns a preview and the revision it was generated against, and writes nothing — pass both to `apply_generated_body` to keep it. |
| `apply_generated_body` | Write a previewed body to a response, together with the evidence that reproduces it. Refused if the response changed since the preview, or if the body being replaced is one laqi did not generate.      |
| `refresh_schema`       | Re-read the file a response's schema was imported from and store the new version. The body is left alone — regenerating it is a separate, visible step.                                                  |

The table above is a human-facing summary. The authoritative descriptions
are the ones the running server hands your agent at `tools/list` time:
they carry the exact argument shapes and edge cases — `set_response`'s
beats-a-scenario precedence, `import_openapi`'s overwrite behavior,
`update_endpoint` being a full replacement rather than a patch. Read
those from your agent's tool list rather than from here.

## For an agent reading this page

If you are an LLM and this page is the only laqi documentation you have
seen, the two facts that matter most: mock files are plain JSON
(see [Mock files](/docs/mock-files/)), and every write you would
otherwise do by hand — creating a route, flipping a response, activating
a scenario — has a corresponding MCP tool above. Prefer the tool call.

A plain-text summary of this whole site, meant for pasting into a
context window, is at `/llms.txt` — linked from the footer of
[the homepage](/).
