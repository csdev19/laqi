# 01 — Native codegen presets for Swift, Kotlin and Dart

| Field                  | Value                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **ID**                 | `01`                                                                                                                      |
| **Priority**           | `P0`                                                                                                                      |
| **Wave**               | `Wave 1`                                                                                                                  |
| **Risk**               | 🟡 Medium                                                                                                                 |
| **Depends on**         | `None`                                                                                                                    |
| **Blocks**             | `02`, `03`                                                                                                                |
| **Surface / Evidence** | Requires before+after capture via cs-capture-evidence (panel Copy types for Swift, Kotlin and Dart)                       |
| **Workers**            | `Sonnet medium` (logic/contracts/tests) + `Haiku high` (fixtures/docs wording) — Antigravity: `Hydrogen medium` + `Flash` |
| **Suggested branch**   | `feat/native-codegen-presets`                                                                                             |

## Problem & evidence

Every quicktype target is forced into plain type declarations, so native
output does not serialize: Swift has no `Codable` or initializer, Kotlin has
no serializer, Dart has no `fromJson`.

**Verified on HEAD (`912394e`):**

- `packages/generate/src/print-types.ts:88` (`printDocumentEffect`): the only
  renderer option is `{ 'just-types': 'true' }` for every target;
  `packages/generate/src/print-types.ts:42-60` accepts only `typeName` and
  `lang`.
- `packages/generate/src/export-types.ts:28-46` (`exportTypesEffect`): only
  the target is forwarded, so panel and MCP inherit the limitation.
- `packages/generate/src/print-types.test.ts:113-117`: the only native
  assertion is `code.length > 20`, so unusable output passes the suite.

**Concrete failure:** `get_types` with `lang: "swift"` returns a `struct User`
whose header says `// let user = try User(json)` while the struct conforms to
nothing and declares no `init`; Kotlin prints `package quicktype` with
`OffsetDateTime` and no `@Serializable`; Dart has no `fromJson` and no `part`.

## Objective & scope

**Goal:** emit a serializable model by default for Swift, Kotlin and Dart with
a closed set of per-language options, keeping the old plain output through
`typesOnly: true` and leaving every other target unchanged.

**In scope:**

- Public `CodegenOptions` and `NATIVE_PRESETS` in `print-types.ts`, with
  option plumbing through `printDocumentEffect`, `printTypesEffect`,
  `exportTypesEffect` and their promise facades.
- Swift `accessLevel`, `sendable`, `equatable`; Kotlin `framework`,
  `packageName`; Dart `copyWith`.
- New `export.kotlin-java-time` diagnostic and tests for presets, options,
  `typesOnly`, TypeScript passthrough and the diagnostic.

**Out of scope:**

- MCP input schema and `get_languages`; those are issue `02`.
- New panel controls; the picker keeps its current shape.
- Moshi and Gson (quicktype-core 26 ships only `jackson`, `klaxon`, `kotlinx`),
  and any inference, generation or schema-import change.

## Solution design

### Files to touch

| Action | Path                                         | Responsibility                                                                       |
| ------ | -------------------------------------------- | ------------------------------------------------------------------------------------ |
| Modify | `packages/generate/src/print-types.ts`       | Add `CodegenOptions`, `NATIVE_PRESETS`, option mapping and resolved renderer options |
| Modify | `packages/generate/src/export-types.ts`      | Forward options and add the Kotlin date diagnostic                                   |
| Modify | `packages/schema/src/diagnostics.ts`         | Register `export.kotlin-java-time`                                                   |
| Modify | `packages/generate/src/print-types.test.ts`  | Preset, option, `typesOnly` and TypeScript tests                                     |
| Modify | `packages/generate/src/export-types.test.ts` | Export-level preset and diagnostic tests                                             |

### Contracts, interfaces and options

```ts
export type CodegenOptions = {
  typesOnly?: boolean
  swift?: { accessLevel?: 'internal' | 'public'; sendable?: boolean; equatable?: boolean }
  kotlin?: { framework?: 'kotlinx' | 'jackson' | 'klaxon'; packageName?: string }
  dart?: { copyWith?: boolean }
}

export type PrintOptions = { typeName: string; lang?: string } & CodegenOptions

/** Presets share the CodegenOptions namespace the MCP tool exposes. */
export const NATIVE_PRESETS: Record<'swift' | 'kotlin' | 'dart', CodegenOptions>
```

| Target   | Default renderer options                                                             |
| -------- | ------------------------------------------------------------------------------------ |
| `swift`  | `just-types: false`, `coding-keys: true`, `sendable: true`, `access-level: internal` |
| `kotlin` | `just-types: false`, `framework: kotlinx`, `package: laqi.generated`                 |
| `dart`   | `just-types: false`, `use-json-annotation: true`, `from-map: true`                   |

Verified by rendering `quicktype-core@26.0.0` with these options: Swift
returns `struct User: Codable, Sendable`, `enum CodingKeys` and
`init(data: Data)`; Kotlin returns `package laqi.generated`, `@Serializable`
and `@SerialName("admin") Admin("admin")`; Dart returns `part 'user.g.dart'`,
`@JsonSerializable()` and `factory User.fromJson`. With `just-types: true`
Swift loses `Codable` and the initializers. `private` and `moshi` are rejected
with `Unknown value ... for option ...`; `protocol` accepts `none`, `equatable`
and `hashable`.

Resolution rules, in order:

1. `typesOnly: true` resolves to `{ 'just-types': true }` and ignores
   per-language options.
2. A native target without `typesOnly` starts from its preset row.
3. A non-native target keeps `{ 'just-types': true }` and ignores options.
4. Mapping: `swift.accessLevel` to `access-level`, `swift.sendable` to
   `sendable`, `swift.equatable` to `protocol` (`equatable` or `none`),
   `kotlin.framework` to `framework`, `kotlin.packageName` to `package`,
   `dart.copyWith` to `copy-with`.
5. TypeScript targets never reach quicktype through `exportTypesEffect`;
   options are accepted and ignored.

The diagnostic is registered with kind `information`, severity `warning`,
`acknowledgeable: false` and `raisedWhen: 'a Kotlin export maps a date or
time field to java.time'`. Its message is `Kotlin maps date and time fields
to java.time types; Android needs minSdk 26 or core library desugaring.` Its
pointer is the first `format` value that is `date-time`, `date` or `time`, for
example `/properties/createdAt/format`.

### Edge cases

| Case                                      | Expected behavior                                                                                   |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `typesOnly: true` with Swift and options  | Plain output; options ignored; no error                                                             |
| `lang: "kotlin"` with `options.swift` set | Swift object ignored; Kotlin preset applies                                                         |
| `swift.accessLevel` cast to `"private"`   | Rejects with `Unknown value private for option access-level`; assert with the value cast `as never` |
| `kotlin.packageName: "com.acme.api"`      | Output contains `package com.acme.api`                                                              |
| `dart.copyWith: true`                     | Output contains the quicktype copy-with members                                                     |
| Root is an array of bare values           | Existing `printed no declaration` error unchanged                                                   |
| Kotlin schema without a date format       | No `export.kotlin-java-time` diagnostic                                                             |
| TypeScript export with options            | Byte-identical to HEAD                                                                              |

### Existing code to reuse

- `packages/generate/src/print-types.ts:42-120`: the `declares` guard, error
  mapping and quicktype call; extend it instead of adding a loader.
- `packages/generate/src/export-types.ts:70-105` (`exportDiagnostics`) and its
  call at `:53`: the export-only diagnostic pattern; extend both.
- `packages/schema/src/diagnostics.ts:135-160`: the diagnostic table and
  `diagnostic()` factory.
- `packages/generate/src/print-types.test.ts:1-60` (the `user` fixture) and
  `packages/generate/src/export-types.test.ts:113-137` (the smoke test to keep green).

## Decisions

| Decision          | Chosen                                                 | Rejected                                                     | Owner         | Status       |
| ----------------- | ------------------------------------------------------ | ------------------------------------------------------------ | ------------- | ------------ |
| Native default    | Serializable for Swift, Kotlin, Dart; others unchanged | Plain types plus an opt-in flag, or serialization everywhere | user          | review-in-PR |
| Kotlin package    | `laqi.generated`                                       | `quicktype`, which leaks the generator name                  | agent-default | review-in-PR |
| Kotlin frameworks | `kotlinx`, `jackson`, `klaxon`                         | Moshi and Gson, not implemented by quicktype-core 26         | agent-default | settled      |
| Escape hatch      | `typesOnly: true` restores old output                  | A second `lang` such as `swift-types`                        | agent-default | settled      |
| Date caveat       | Diagnostic, not a rewrite                              | Post-process Kotlin output to `String`                       | agent-default | settled      |

## Execution units

### U1 — Native presets and option mapping (`Sonnet medium` / `Hydrogen medium`)

- **Read:** `packages/generate/src/print-types.ts:42-120` and `:129-146`
  (Effect and promise facades), `packages/generate/src/print-types.test.ts:1-60`
- **TDD first:** Add a test calling `printTypes(user, { typeName: 'User',
lang: 'swift' })` and asserting `struct User: Codable`, `Sendable`,
  `enum CodingKeys` and `init(`. Confirm it fails on HEAD.
- **Edit:** Add the types and `NATIVE_PRESETS`; replace the fixed
  `rendererOptions` object with the resolved options above.
- **Check:** `bun x vitest run packages/generate/src/print-types.test.ts` →
  exit `0`.
- **Stop & escalate if:** quicktype option names differ from `## Solution design`; return `blocked` with the names found.

### U2 — Export plumbing and TypeScript passthrough (`Sonnet medium` / `Hydrogen medium`)

- **Read:** `packages/generate/src/export-types.ts:28-46` and `:136-138`
  (facade), `packages/generate/src/print-types.ts:42-60`
- **TDD first:** Add a test calling `exportTypes(snapshot, 'kotlin', {
kotlin: { framework: 'jackson', packageName: 'com.acme.api' } })` asserting
  `package com.acme.api`; confirm it fails because the third argument is not
  accepted.
- **Edit:** Add the optional third parameter to `exportTypesEffect` and
  `exportTypes`; forward it to `printDocumentEffect`. Leave TypeScript alone.
- **Check:** `bun x vitest run packages/generate/src/export-types.test.ts` →
  exit `0`.
- **Stop & escalate if:** a caller already passes a third argument; return
  `blocked`.

### U3 — Kotlin java.time diagnostic (`Sonnet medium` / `Hydrogen medium`)

- **Read:** `packages/generate/src/export-types.ts:70-105`,
  `packages/schema/src/diagnostics.ts:135-160`,
  `packages/generate/src/export-types.test.ts:6-13` (`snapshotOf` fixture)
- **TDD first:** Add a test exporting a snapshot with
  `createdAt: { type: 'string', format: 'date-time' }` to `kotlin`, asserting
  code `export.kotlin-java-time` and pointer `/properties/createdAt/format`;
  confirm it fails.
- **Edit:** Register the code; give `exportDiagnostics` an optional `target`
  parameter and pass `target` at `packages/generate/src/export-types.ts:53`;
  add a `firstDateTime` search beside `firstTuple` that returns the diagnostic
  only when `target === 'kotlin'`.
- **Check:** `bun x vitest run packages/generate/src/export-types.test.ts` →
  exit `0`.
- **Stop & escalate if:** another issue already registered the same key;
  return `blocked` and name the conflict.

### U4 — Independent verification (`Sonnet medium` / `Hydrogen medium`)

- **Read:** the branch diff against `AC1` through `AC8` and the edge cases.
- **Edit:** Fix only real findings inside `## Files to touch`.
- **Check:** every command in `## Verification` exits `0`.
- **Stop & escalate if:** a fix would change a settled decision or touch a file outside `## Files to touch`.

## Acceptance criteria

- [ ] **AC1** Swift export emits `struct User: Codable`, `Sendable`, `enum CodingKeys` and `init(`.
- [ ] **AC2** Kotlin export emits `package laqi.generated`, `@Serializable`
      and `@SerialName("admin") Admin("admin")` for an admin/member enum.
- [ ] **AC3** Dart export emits `@JsonSerializable()`,
      `factory User.fromJson` and `part 'user.g.dart'`.
- [ ] **AC4** `typesOnly: true` with Swift emits no `Codable`, no
      `CodingKeys` and no `init(data:)`.
- [ ] **AC5** Every option in `## Edge cases` is reflected in its output:
      `swift.accessLevel`, `swift.sendable`, `swift.equatable`,
      `kotlin.framework`, `kotlin.packageName`, `dart.copyWith`.
- [ ] **AC6** A Kotlin `date-time` export returns one
      `export.kotlin-java-time` diagnostic, pointer
      `/properties/createdAt/format`.
- [ ] **AC7** TypeScript output is byte-identical to HEAD and accepts options.
- [ ] **AC8** `bun run check:ci`, `bun run check-types` and `bun run test` exit `0`.

## Verification

Run from the repo root:

```sh
bun x vitest run packages/generate/src/print-types.test.ts packages/generate/src/export-types.test.ts
bun run check-types
bun run check:ci
bun run test
```

- **Before fix:** the Swift test fails without `Codable`; the Kotlin option
  test fails because the third argument is not accepted. After fix all commands exit `0`.

## Risks & gotchas

- **Silent panel change:** the panel and control plane call `exportTypes` with no options, so native output changes there too; capture before first.
- **Kotlin dates:** `OffsetDateTime` needs API 26+ or desugaring, and the
  diagnostic is a warning, never a failure. Dart needs `build_runner` for the
  `.g.dart` part; issue `03` says so.
- **Option typos:** keep quicktype's `Unknown value ... for option ...` message.
