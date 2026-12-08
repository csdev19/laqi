# 03 — Native client setup guide and AI setup prompt

| Field                  | Value                                                                                                                   |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **ID**                 | `03`                                                                                                                    |
| **Priority**           | `P1`                                                                                                                    |
| **Wave**               | `Wave 3`                                                                                                                |
| **Risk**               | 🟢 Low                                                                                                                  |
| **Depends on**         | `01`, `02`                                                                                                              |
| **Blocks**             | `None`                                                                                                                  |
| **Surface / Evidence** | Requires before+after capture via cs-capture-evidence (laqi.dev native clients page and AI agents page)                 |
| **Workers**            | `Sonnet medium` (technical accuracy) + `Haiku high` (sidebar and link edits) — Antigravity: `Hydrogen medium` + `Flash` |
| **Suggested branch**   | `docs/native-client-setup`                                                                                              |

## Problem & evidence

The setup prompt teaches one address, `http://127.0.0.1:8000`, and forbids
`--share` and non-loopback hosts. A mobile app cannot reach it: the Android
emulator maps the host to `10.0.2.2`, a physical device needs the LAN address
or the tunnel, and both platforms block cleartext HTTP by default, so an agent
sets laqi up "successfully" and the app fails at the first request.

**Verified on HEAD (`912394e`):**

- `apps/site/src/content/docs/docs/ai-agents.md:74-82`: the setup prompt names
  `http://127.0.0.1:8000` and forbids `--share` and non-loopback `--host`.
- `README.md:353-365`: the same prompt, with the same restriction.
- `apps/site/src/content/docs/docs/panel.md:163-177`: the sharing section
  never mentions an emulator host, ATS or Android cleartext.
- `apps/site/src/content/docs/docs/data-generators.md:88-100`: lists the 27
  languages without the native presets or options issue `01` adds.
- `apps/site/astro.config.mjs:57-64`: the sidebar has no native client entry.
- `apps/cli/src/index.ts:35-41`: `--host` defaults to `127.0.0.1`, `--share`
  opens a public URL, and `--public` is the only way to drop its bearer token.
- `apps/cli/src/serve.ts:549-553`: the panel and control plane mount only when
  the host is loopback, and `/__laqi/*` 404s otherwise.

**Concrete failure:** on an Android project the agent starts laqi on loopback,
writes `http://127.0.0.1:8000` into the app, and the emulator cannot connect.
A physical iPhone fails the same way, and a correct LAN URL stays blocked until
ATS is configured, so the agent debugs the app instead of the setup.

## Objective & scope

**Goal:** give native teams one page that maps platform to reachable address
and shows the transport exceptions, and make the setup prompt ask for the
platform before choosing how to start laqi.

**In scope:** the new page, its sidebar entry, the setup-prompt change in the
site and README, the native presets section in `data-generators.md`, and a
link from `panel.md`.

**Out of scope:**

- Server, CLI or MCP behavior changes.
- Framework networking code beyond the two transport exceptions.
- A generated sample app, CI job or mock-format explanation; link existing pages.

## Solution design

### Files to touch

| Action | Path                                                 | Responsibility                                                           |
| ------ | ---------------------------------------------------- | ------------------------------------------------------------------------ |
| Create | `apps/site/src/content/docs/docs/native-clients.md`  | Platform-to-address table, ATS and cleartext snippets, native types flow |
| Modify | `apps/site/astro.config.mjs`                         | Add `docs/native-clients` to the sidebar                                 |
| Modify | `apps/site/src/content/docs/docs/ai-agents.md`       | Setup prompt asks for platform; link the new page                        |
| Modify | `README.md`                                          | Same setup prompt change                                                 |
| Modify | `apps/site/src/content/docs/docs/data-generators.md` | Native presets, options and `typesOnly`                                  |
| Modify | `apps/site/src/content/docs/docs/panel.md`           | Link the new page from the sharing section                               |

### Contracts and exact page content

Frontmatter, exactly:

```yaml
---
title: Mobile and desktop clients
description: Reach the mock server from iOS, Android and desktop apps, and generate serializable models for them.
---
```

Required sections and exact facts:

1. **Address table** with these rows:

| Client                      | Address                    | How laqi starts       |
| --------------------------- | -------------------------- | --------------------- |
| iOS simulator               | `http://127.0.0.1:8000`    | `laqi`                |
| Android emulator            | `http://10.0.2.2:8000`     | `laqi`                |
| Genymotion                  | `http://10.0.3.2:8000`     | `laqi`                |
| Physical device, same Wi-Fi | `http://LAN_IP:8000`       | `laqi --host 0.0.0.0` |
| Any network                 | the printed `https://` URL | `laqi --share`        |

2. **Exposure warnings:** `--host 0.0.0.0` serves unauthenticated mocks to
   every reachable host with no panel or control plane; with `--share` every
   mock request needs `Authorization: Bearer <token>` unless `--public`.
3. **iOS ATS snippet** inside `Info.plist`:

```xml
<key>NSAppTransportSecurity</key>
<dict>
  <key>NSAllowsLocalNetworking</key>
  <true/>
</dict>
```

Say a LAN hostname may need an `NSExceptionDomains` entry, `--share` is HTTPS
and needs none, and never recommend `NSAllowsArbitraryLoads`.

4. **Android cleartext snippet** in `src/debug/res/xml/network_security_config.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">10.0.2.2</domain>
  </domain-config>
</network-security-config>
```

Add `android:networkSecurityConfig="@xml/network_security_config"` to the app
module's `src/debug/AndroidManifest.xml`; it must not ship in release builds.

5. **Desktop and types:** Electron and Tauri use the web address and browser
   CORS; SwiftUI and Compose Desktop use the native presets. `get_types`
   returns Swift `Codable`, Kotlin `@Serializable` and Dart
   `@JsonSerializable()` by default; `get_languages` lists targets and options;
   `typesOnly: true` restores plain declarations; Dart needs `build_runner`;
   Kotlin `OffsetDateTime` needs API 26+ or desugaring.

### Edge cases

| Case                                            | Expected behavior                                                                                           |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| iPhone simulator; Android phone; Electron/Tauri | Loopback; the phone needs `--host` or `--share`, never `127.0.0.1`; desktop web clients use the web address |

### Existing code to reuse

- `apps/site/src/content/docs/docs/ai-agents.md:70-88`: the setup prompt shape
  to extend, not replace.
- `apps/site/src/content/docs/docs/panel.md:163-177`: the sharing wording and
  its security claims; link from here instead of duplicating.
- `apps/site/src/content/docs/docs/data-generators.md:88-100`,
  `apps/site/astro.config.mjs:47-65` and
  `apps/site/src/content/docs/docs/quick-start.md:1-10`: the language list,
  sidebar groups and Starlight frontmatter.

## Decisions

| Decision                | Chosen                                                     | Rejected                                             | Owner         | Status       |
| ----------------------- | ---------------------------------------------------------- | ---------------------------------------------------- | ------------- | ------------ |
| Physical-device default | `--share` for untrusted networks, `--host` for trusted LAN | Always `--host`, which exposes unauthenticated mocks | user          | review-in-PR |
| ATS guidance            | `NSAllowsLocalNetworking` only                             | `NSAllowsArbitraryLoads`                             | agent-default | settled      |
| Android guidance        | Debug-only network security config                         | `usesCleartextTraffic` in the main manifest          | agent-default | settled      |

## Execution units

### U1 — Write the native clients page (`Sonnet medium` / `Hydrogen medium`)

- **Read:** `apps/site/src/content/docs/docs/panel.md:155-180`,
  `apps/site/src/content/docs/docs/ai-agents.md:60-110`,
  `apps/site/src/content/docs/docs/data-generators.md:85-126`
- **TDD first:** Write the address table and both snippets first, then the site
  build; it fails on a malformed snippet and passes once they are valid XML.
- **Edit:** Add the five sections and snippets under
  `## Contracts and exact page content`.
- **Check:** `bun run build --filter=@laqi/site` → exit `0`.
- **Stop & escalate if:** `--host` or `--share` behaves differently from the warning; return `blocked`.

### U2 — Sidebar and links (`Haiku high` / `Flash`)

- **Read:** `apps/site/astro.config.mjs:47-65`,
  `apps/site/src/content/docs/docs/panel.md:160-178`
- **TDD first:** No code test; the link check after the edit is the assertion.
- **Edit:** Add `{ slug: 'docs/native-clients' }` to the "AI agents" group and
  the sentence `Reaching the mocks from a phone, simulator or desktop app is
covered in [Mobile and desktop clients](/docs/native-clients/).` after the
  panel's `--host 0.0.0.0` paragraph.
- **Check:** `bun scripts/site/content-lint.ts apps/site/src` → exit `0`.
- **Stop & escalate if:** the cited group or paragraph text differs; return `blocked`.

### U3 — Setup prompt asks for the platform (`Haiku high` / `Flash`)

- **Read:** `apps/site/src/content/docs/docs/ai-agents.md:60-90`,
  `README.md:345-370`
- **TDD first:** No code test; the prompt text is reviewed verbatim.
- **Edit:** In both prompts add to step 2, before the loopback claim: `If this
project is a mobile or desktop app, ask which platform and device or
simulator first, then use the address table in /docs/native-clients/ instead
of 127.0.0.1.`
- **Check:** `bun scripts/site/content-lint.ts apps/site/src` → exit `0`.
- **Stop & escalate if:** either prompt lost the cited loopback sentence; return `blocked`.

### U4 — Native presets in the types page (`Haiku high` / `Flash`)

- **Read:** `apps/site/src/content/docs/docs/data-generators.md:85-126`
- **TDD first:** No code test; the site build is the assertion.
- **Edit:** After the language list add `### Native targets`: Swift defaults
  to `Codable` with `CodingKeys`, `Sendable` and an initializer; Kotlin to
  `kotlinx.serialization` with package `laqi.generated`; Dart to
  `json_serializable` with `fromMap` and `build_runner`; `get_languages` lists
  options; `typesOnly: true` restores plain declarations; Kotlin dates need
  API 26+ or desugaring. Link `/docs/native-clients/`.
- **Check:** `bun run build --filter=@laqi/site` → exit `0`.
- **Stop & escalate if:** issue `01` or `02` did not ship these names; return `blocked`.

### U5 — Link check and review (`Sonnet medium` / `Hydrogen medium`)

- **Read:** the branch diff against `AC1` to `AC7`; **Edit:** fix only broken
  links, snippets or contradicted claims; **Check:** `## Verification` exits
  `0`; **Stop & escalate if:** a claim cannot be verified against the CLI.

## Acceptance criteria

- [ ] **AC1** `/docs/native-clients/` builds with the five address rows and
      both transport snippets.
- [ ] **AC2** The sidebar links the page under "AI agents".
- [ ] **AC3** The page says `--host 0.0.0.0` has no auth or panel, and
      `--share` needs a bearer token unless `--public`.
- [ ] **AC4** Both setup prompts ask for the platform before choosing an address.
- [ ] **AC5** `data-generators.md` documents the three presets,
      `get_languages` and `typesOnly`.
- [ ] **AC6** The page separates Electron/Tauri (web) from SwiftUI/Compose
      Desktop (native presets).
- [ ] **AC7** Site build, content lint and linkinator exit `0`.

## Verification

Run from the repo root:

```sh
bun run build --filter=@laqi/site
bun scripts/site/content-lint.ts apps/site/src
bunx --bun linkinator . --server-root apps/site/dist --recurse --silent --skip "^https://laqi\.dev" --skip "^http://127\.0\.0\.1:8000"
```

- **Before fix:** the page and its sidebar entry do not exist; after fix all
  commands exit `0` and the links resolve.

## Risks & gotchas

- **Wrong ATS claim:** iOS versions differ on local-network exceptions. Say
  "use this key and add an exception domain for a qualified hostname", never
  "ATS never applies to IPs".
- **`--host` exposure:** mocks are unauthenticated there; the warning and the
  `--share` alternative are acceptance criteria.
- **Doc drift:** name the shipped defaults from `01` and `02`, not the planned
  ones. The Android snippet is debug-only; never suggest a main-manifest
  `usesCleartextTraffic`.
