import { diagnostic, type Diagnostic, type SchemaSnapshot } from '@laqi/schema'
import { Effect } from 'effect'
import { KNOWN_SOURCE_KINDS } from '@laqi/schema'
import { PrintError } from './errors'
import { printDocumentTypeScript } from './print-document'
import { catalog, type LanguageCapability } from './languages'
import { printDocumentEffect, supportedLanguagesEffect, type CodegenOptions } from './print-types'
import { generateRuntime } from './services/runtime'
import { Quicktype } from './services/quicktype'

export type Exported = {
  code: string
  language: string
  diagnostics: Diagnostic[]
}

/**
 * A stored schema → source code, with what the target could not express.
 *
 * Reads the document directly. Going through `Shape` on the way out would
 * drop whatever the document says beyond it, which is the whole reason the
 * document is what gets stored.
 *
 * The diagnostics are about the EXPORT, not about the schema: they say what
 * this particular target lost on the way to code. They are returned, never
 * stored — the snapshot's own diagnostics describe the import, and mixing
 * the two would make a re-export change a response's recorded history.
 */
export const exportTypesEffect = (
  snapshot: SchemaSnapshot,
  target?: string,
  options?: CodegenOptions,
): Effect.Effect<Exported, PrintError, Quicktype> =>
  Effect.gen(function* () {
    // TypeScript is not a translation: it is the language a laqi schema is
    // written in and read back from. laqi prints it itself, keys where the
    // schema has them, `$defs` under their own names, real tuples. Every
    // other language is a translation and goes to quicktype.
    if (target === undefined || TYPESCRIPT.has(target)) {
      return {
        code: printDocumentTypeScript(snapshot.document, snapshot.name),
        language: 'typescript',
        diagnostics: [],
      }
    }

    const printed = yield* printDocumentEffect(snapshot.document, {
      typeName: snapshot.name,
      lang: target,
      ...options,
    })

    return {
      code: printed.code,
      language: printed.language,
      diagnostics: exportDiagnostics(snapshot, target),
    }
  })

/** The names quicktype accepts for its TypeScript target. */
const TYPESCRIPT = new Set(['typescript', 'ts'])

/**
 * What the exporter lost that the schema kept.
 *
 * Only tuples, for now, and for one reason: quicktype renders no fixed-arity,
 * per-position tuple type in any target it has, so `[string, number]` comes
 * out as an array of `string | number` — a type that accepts three strings.
 * Generation is unaffected; it runs from the compiled plan, which knows the
 * arity. Anyone copying the exported types has to be told the difference.
 * TypeScript never gets here: laqi prints it with real tuples.
 */
export function exportDiagnostics(snapshot: SchemaSnapshot, target?: string): Diagnostic[] {
  const diagnostics: Diagnostic[] = []

  const tuple = firstTuple(snapshot.document, '')
  if (tuple !== undefined) {
    diagnostics.push(
      diagnostic(
        'export.tuple-approximated',
        'this target has no fixed-length tuple type, so the exported code accepts an array of any length; laqi still generates the exact arity',
        tuple,
      ),
    )
  }

  // Kotlin is the one native target whose date types need a platform floor:
  // quicktype prints java.time, which Android only has from API 26.
  if (target === 'kotlin') {
    const dateTime = firstDateTime(snapshot.document, '')
    if (dateTime !== undefined) {
      diagnostics.push(
        diagnostic(
          'export.kotlin-java-time',
          'Kotlin maps date and time fields to java.time types; Android needs minSdk 26 or core library desugaring.',
          dateTime,
        ),
      )
    }
  }

  return diagnostics
}

/** The pointer to the first tuple in the document, if it holds one. */
function firstTuple(node: unknown, pointer: string): string | undefined {
  if (Array.isArray(node)) {
    for (const [index, item] of node.entries()) {
      const found = firstTuple(item, `${pointer}/${index}`)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (typeof node !== 'object' || node === null) return undefined

  const entries = Object.entries(node as Record<string, unknown>)
  for (const [key, value] of entries) {
    if (key === 'prefixItems' && Array.isArray(value)) return `${pointer}/prefixItems`
    const found = firstTuple(value, `${pointer}/${escapePointer(key)}`)
    if (found !== undefined) return found
  }
  return undefined
}

/** The pointer to the first `format` of `date-time`, `date` or `time`, if the document has one. */
function firstDateTime(node: unknown, pointer: string, named = false): string | undefined {
  if (Array.isArray(node)) {
    for (const [index, item] of node.entries()) {
      const found = firstDateTime(item, `${pointer}/${index}`, named)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (typeof node !== 'object' || node === null) return undefined

  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    // Under `properties` and friends the keys are names the author chose, so a
    // property called `default` or `format` is a schema, not a keyword.
    if (!named && key === 'format' && typeof value === 'string' && DATE_FORMATS.has(value)) {
      return `${pointer}/format`
    }
    // Data keywords hold instance values, not schema: a `format` in them is data.
    if (!named && DATA_KEYWORDS.has(key)) continue
    const found = firstDateTime(
      value,
      `${pointer}/${escapePointer(key)}`,
      !named && NAMED_MAPS.has(key),
    )
    if (found !== undefined) return found
  }
  return undefined
}

/** Keywords whose value maps author-chosen names to schemas. */
const NAMED_MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions'])
const DATA_KEYWORDS = new Set(['examples', 'example', 'default', 'const', 'enum'])
const DATE_FORMATS = new Set(['date-time', 'date', 'time'])

/** RFC 6901: `~` is `~0` and `/` is `~1`, in that order. */
function escapePointer(segment: string): string {
  return segment.replaceAll('~', '~0').replaceAll('/', '~1')
}

export type Capabilities = {
  /** Source kinds `importSchema` serves. */
  inputs: string[]
  /** Code targets `exportTypes` serves. */
  exports: { targets: string[] }
  /** Every target with its native preset and options, sorted by display name. */
  languages: LanguageCapability[]
}

/**
 * What this build can actually do, for a caller that has to choose.
 *
 * Derived from the code rather than written down beside it: a hand-kept list
 * is a list that goes stale, and the failure mode is a panel offering a
 * target that errors when picked.
 */
export const capabilitiesEffect: Effect.Effect<Capabilities, PrintError, Quicktype> = Effect.gen(
  function* () {
    const languages = yield* supportedLanguagesEffect
    return {
      inputs: [...KNOWN_SOURCE_KINDS],
      exports: { targets: languages.map((language) => language.name) },
      languages: catalog(languages),
    }
  },
)

export async function exportTypes(
  snapshot: SchemaSnapshot,
  target?: string,
  options?: CodegenOptions,
): Promise<Exported> {
  return generateRuntime().runPromise(exportTypesEffect(snapshot, target, options))
}

export async function capabilities(): Promise<Capabilities> {
  return generateRuntime().runPromise(capabilitiesEffect)
}
