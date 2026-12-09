import { NATIVE_PRESETS, type CodegenOptions } from './print-types'

/** One export target, with the native preset and options an agent may pass back. */
export type LanguageCapability = {
  name: string
  displayName: string
  /** Issue 01's namespace, so an agent can pass it back unchanged. */
  preset: { typesOnly: boolean } & CodegenOptions
  options: {
    name: string
    type: 'boolean' | 'string'
    values?: (string | boolean)[]
    default: string | boolean
  }[]
}

type OptionEntry = Pick<LanguageCapability, 'preset' | 'options'>

/**
 * The native targets' options, keyed by quicktype language name. Defaults come
 * from `NATIVE_PRESETS` so the catalog cannot disagree with what is printed.
 */
const OPTION_CATALOG: Record<string, OptionEntry> = {
  swift: {
    preset: { typesOnly: false, ...structuredClone(NATIVE_PRESETS.swift) },
    options: [
      {
        name: 'accessLevel',
        type: 'string',
        values: ['internal', 'public'],
        default: NATIVE_PRESETS.swift.swift?.accessLevel ?? 'internal',
      },
      { name: 'sendable', type: 'boolean', default: NATIVE_PRESETS.swift.swift?.sendable ?? true },
      {
        name: 'equatable',
        type: 'boolean',
        default: NATIVE_PRESETS.swift.swift?.equatable ?? false,
      },
    ],
  },
  kotlin: {
    preset: { typesOnly: false, ...structuredClone(NATIVE_PRESETS.kotlin) },
    options: [
      {
        name: 'framework',
        type: 'string',
        values: ['kotlinx', 'jackson', 'klaxon'],
        default: NATIVE_PRESETS.kotlin.kotlin?.framework ?? 'kotlinx',
      },
      {
        name: 'packageName',
        type: 'string',
        default: NATIVE_PRESETS.kotlin.kotlin?.packageName ?? 'laqi.generated',
      },
    ],
  },
  dart: {
    preset: { typesOnly: false, ...structuredClone(NATIVE_PRESETS.dart) },
    options: [
      { name: 'copyWith', type: 'boolean', default: NATIVE_PRESETS.dart.dart?.copyWith ?? false },
    ],
  },
}

/**
 * Every target with its preset and options, sorted by display name. Names and
 * display names come from the caller's list, never hard-coded here; a target
 * with no entry prints plain declarations and takes no options.
 */
export function catalog(languages: { name: string; displayName: string }[]): LanguageCapability[] {
  return languages
    .map(({ name, displayName }) => {
      const entry = OPTION_CATALOG[name]
      return {
        name,
        displayName,
        preset: entry ? structuredClone(entry.preset) : { typesOnly: true },
        options: entry ? entry.options.map((option) => ({ ...option })) : [],
      }
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName))
}
