import { Effect } from 'effect'
import { PrintError } from './errors'
import { Quicktype } from './services/quicktype'
import { generateRuntime } from './services/runtime'
import { shapeToJsonSchema } from './json-schema'
import type { Shape } from './shape'

/**
 * Shape → source code in any of quicktype's target languages, through the
 * JSON Schema bridge. quicktype touches ONLY this printing arrow: parsing
 * and data generation never depend on it, so it stays swappable.
 *
 * Dynamic import: quicktype-core is heavy and startup must not pay for it
 * when printing is never used.
 *
 * Tuple handling (spike-verified against quicktype-core 26, both the
 * 2020-12 `prefixItems`/`items:false` form this bridge emits and the older
 * `items: [...]` tuple form): quicktype does NOT render a fixed-arity,
 * per-position tuple type in any target language. It reads `[string,
 * number]` as "an array of at least 2 items, each `string | number`" and
 * renders e.g. TypeScript's `[number | string, number | string,
 * ...(number | string)[]]`, Python's `list[float | str]`, Go's a struct
 * with two optional pointer fields — never two distinct positional types.
 * `items: false` (meant to close the tuple against extra elements) is
 * silently ignored rather than erroring.
 *
 * This is an acceptable degradation for the TYPES path only, per the
 * controller ruling: a union-typed array still type-checks against the
 * real data and is honest about "there's more than one shape of element
 * here" even though it loses per-position precision and arity. It must
 * NEVER be allowed to leak into the DATA path — `generate()` computes
 * tuples directly from the Shape IR (exact length, exact per-position
 * type) and never routes through this JSON Schema bridge at all.
 */
/**
 * What a caller may ask of the native targets. Swift, Kotlin and Dart print a
 * serializable model by default; `typesOnly` restores plain declarations.
 * Every other target ignores all of it.
 */
export type CodegenOptions = {
  typesOnly?: boolean
  swift?: { accessLevel?: 'internal' | 'public'; sendable?: boolean; equatable?: boolean }
  kotlin?: { framework?: 'kotlinx' | 'jackson' | 'klaxon'; packageName?: string }
  dart?: { copyWith?: boolean }
}

export type PrintOptions = { typeName: string; lang?: string } & CodegenOptions

/** Presets share the CodegenOptions namespace the MCP tool exposes. */
export const NATIVE_PRESETS: Record<'swift' | 'kotlin' | 'dart', CodegenOptions> = {
  swift: { swift: { accessLevel: 'internal', sendable: true, equatable: false } },
  kotlin: { kotlin: { framework: 'kotlinx', packageName: 'laqi.generated' } },
  dart: { dart: { copyWith: false } },
}

type RendererOptions = Record<string, string | boolean>

/**
 * The quicktype renderer options for one target. `typesOnly` and every
 * non-native target stay on plain declarations; a native target starts from
 * its preset and applies the caller's per-language options on top.
 */
function resolveRendererOptions(lang: string, options: CodegenOptions): RendererOptions {
  if (options.typesOnly === true) return { 'just-types': true }

  switch (lang) {
    // quicktype lists `swift4` as an alias of `swift`; it must not fall through to plain types.
    case 'swift':
    case 'swift4': {
      const swift = { ...NATIVE_PRESETS.swift.swift, ...options.swift }
      return {
        'just-types': false,
        'coding-keys': true,
        sendable: swift.sendable ?? true,
        'access-level': swift.accessLevel ?? 'internal',
        protocol: swift.equatable === true ? 'equatable' : 'none',
      }
    }
    case 'kotlin': {
      const kotlin = { ...NATIVE_PRESETS.kotlin.kotlin, ...options.kotlin }
      return {
        'just-types': false,
        framework: kotlin.framework ?? 'kotlinx',
        package: kotlin.packageName ?? 'laqi.generated',
      }
    }
    case 'dart': {
      const dart = { ...NATIVE_PRESETS.dart.dart, ...options.dart }
      return {
        'just-types': false,
        'use-json-annotation': true,
        'from-map': true,
        'copy-with': dart.copyWith === true,
      }
    }
    default:
      return { 'just-types': true }
  }
}

/**
 * A JSON Schema document → source code, in any language quicktype targets.
 *
 * The document form is the primitive: a response that stores a schema prints
 * from that schema directly, rather than being round-tripped through a Shape
 * that would drop whatever the document says beyond it.
 */
export const printDocumentEffect = (
  document: Record<string, unknown>,
  options: PrintOptions,
): Effect.Effect<{ code: string; language: string }, PrintError, Quicktype> =>
  Effect.gen(function* () {
    const {
      quicktype,
      InputData,
      JSONSchemaInput,
      FetchingJSONSchemaStore,
      defaultTargetLanguages,
      isLanguageName,
      // quicktype arrives as a service; its load failure is mapped here so
      // this program's error channel stays exactly `PrintError`.
    } = yield* Effect.mapError(
      yield* Quicktype,
      (cause) => new PrintError({ message: cause.message }),
    )

    const requested = options.lang ?? 'typescript'
    // Each language's `name` is `names[0]` (per quicktype-core's own docs), so
    // this type guard alone covers both the canonical name and its aliases —
    // and it narrows `requested` to quicktype's LanguageName union for us.
    if (!isLanguageName(requested)) {
      const names = defaultTargetLanguages.map((l) => l.name).join(', ')
      return yield* Effect.fail(
        new PrintError({
          message: `unknown language ${JSON.stringify(requested)} — supported: ${names}`,
        }),
      )
    }
    const lang = requested

    const render = (rendererOptions: RendererOptions) =>
      Effect.tryPromise({
        try: async () => {
          const input = new JSONSchemaInput(new FetchingJSONSchemaStore())
          await input.addSource({
            name: options.typeName,
            schema: JSON.stringify(document),
          })
          const inputData = new InputData()
          inputData.addInput(input)

          const result = await quicktype({ inputData, lang, rendererOptions })
          return { code: result.lines.join('\n') }
        },
        catch: (e) => new PrintError({ message: String(e) }),
      })

    const rendererOptions = resolveRendererOptions(lang, options)
    const { code } = yield* render(rendererOptions)
    // A serializable preset prints header, import and helper lines that
    // contain the type name even for a root with nothing to declare (a Dart
    // `part 'todos.g.dart'`, a Swift `typealias`), so the guard below reads
    // the plain rendering, which prints exactly the declarations.
    const plainOptions: RendererOptions = { 'just-types': true }
    // Only Dart needs the extra render: Swift and Kotlin name the root
    // (usage comment, `typealias`) even as plain types, so their output
    // gives the guard the same answer and the second render would be waste.
    const guarded =
      lang === 'dart' && rendererOptions['just-types'] !== true
        ? (yield* render(plainOptions)).code
        : code

    // quicktype declares object types and nothing else. Hand it a root that
    // is not one — an empty array, an array of bare values, a lone value —
    // and most targets print nothing at all, Zod prints a bare import line,
    // and none of them errors. A `[]` body is exactly that root, so without
    // this check the panel's Copy types put an empty string on the clipboard
    // with a 200.
    if (!declares(guarded, options.typeName)) {
      return yield* Effect.fail(
        new PrintError({
          message:
            `${lang} printed no declaration for ${options.typeName}: this target only names ` +
            'object types, and the root of this schema is not one (an empty array, an array ' +
            'of bare values, or a lone value — typically a body that is `[]`). Give the body ' +
            'an object to describe, or build a schema from a model, and export again.',
        }),
      )
    }

    return { code, language: lang }
  })

/**
 * Whether printed code names the type at all. Folded to lowercase
 * alphanumerics on both sides, because a target may render `TodoItem` as
 * `todo_item` or `TodoItemElement` and still have declared it; what no
 * target does is declare a type without its name appearing somewhere.
 */
function declares(code: string, typeName: string): boolean {
  const fold = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '')
  const name = fold(typeName)
  return name.length === 0 || fold(code).includes(name)
}

/** A Shape prints as the document it maps to. */
export const printTypesEffect = (
  shape: Shape,
  options: PrintOptions,
): Effect.Effect<{ code: string; language: string }, PrintError, Quicktype> =>
  printDocumentEffect(shapeToJsonSchema(shape), options)

/**
 * Promise facade preserving the plan's exact contract: resolves with the
 * printed code, rejects (via Effect's FiberFailure, whose message carries
 * the PrintError text) on an unknown language or a quicktype failure.
 */
export async function printTypes(
  shape: Shape,
  options: PrintOptions,
): Promise<{ code: string; language: string }> {
  return generateRuntime().runPromise(printTypesEffect(shape, options))
}

/** Promise facade for the document form. */
export async function printDocument(
  document: Record<string, unknown>,
  options: PrintOptions,
): Promise<{ code: string; language: string }> {
  return generateRuntime().runPromise(printDocumentEffect(document, options))
}

/**
 * All languages quicktype can target.
 *
 * Goes through the `Quicktype` service like `printTypesEffect` does, rather
 * than importing quicktype-core again: two load paths for one dependency
 * would mean two caches, two failure shapes, and a test double that only
 * covers one of them.
 */
export const supportedLanguagesEffect: Effect.Effect<
  { name: string; displayName: string }[],
  PrintError,
  Quicktype
> = Effect.gen(function* () {
  const { defaultTargetLanguages } = yield* Effect.mapError(
    yield* Quicktype,
    (cause) => new PrintError({ message: cause.message }),
  )
  return defaultTargetLanguages.map((l) => ({ name: l.name, displayName: l.displayName }))
})

/** Promise facade, unchanged for callers: resolves with the list, rejects on failure. */
export async function supportedLanguages(): Promise<{ name: string; displayName: string }[]> {
  return generateRuntime().runPromise(supportedLanguagesEffect)
}
