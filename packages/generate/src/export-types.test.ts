import { DIALECT_2020_12, type SchemaSnapshot } from '@laqi/schema'
import { describe, expect, it } from 'vitest'
import { capabilities, exportTypes } from './export-types'
import { supportedLanguages } from './print-types'

function snapshotOf(document: Record<string, unknown>, name = 'Invoice'): SchemaSnapshot {
  return {
    name,
    document: { $schema: DIALECT_2020_12, ...document },
    source: { kind: 'typescript-paste' },
    diagnostics: [],
  }
}

const OBJECT = snapshotOf({
  type: 'object',
  properties: { id: { type: 'string' }, total: { type: 'number' } },
  required: ['id', 'total'],
})

const TUPLE = snapshotOf({
  type: 'object',
  properties: {
    point: {
      type: 'array',
      prefixItems: [{ type: 'number' }, { type: 'number' }],
      items: false,
      minItems: 2,
      maxItems: 2,
    },
  },
  required: ['point'],
})

describe('exporting a stored schema', () => {
  it('prints the document, not a shape derived from it', async () => {
    const exported = await exportTypes(OBJECT)

    expect(exported.language).toBe('typescript')
    expect(exported.code).toContain('Invoice')
    expect(exported.code).toContain('id')
    expect(exported.diagnostics).toEqual([])
  }, 30_000)

  it('prints into another target when asked', async () => {
    const exported = await exportTypes(OBJECT, 'python')

    expect(exported.language).toBe('python')
    expect(exported.code.toLowerCase()).toContain('invoice')
  }, 30_000)

  it('says which language it does not know, rather than printing the wrong one', async () => {
    await expect(exportTypes(OBJECT, 'cobol')).rejects.toThrow(/unknown language/)
  }, 30_000)

  // Plan 6 audit, finding 8, re-verified against the schema path: a stored
  // schema whose root is an array of anything has nothing quicktype can
  // declare, so every translated target fails with a message rather than
  // handing back an empty string. TypeScript is laqi's own printer and has
  // no such gap.
  describe('a schema whose root is an array of anything', () => {
    const ANYTHING_LIST = snapshotOf({ type: 'array', items: {} }, 'Todos')

    it('fails with a message in a translated target instead of exporting nothing', async () => {
      await expect(exportTypes(ANYTHING_LIST, 'typescript-zod')).rejects.toThrow(
        /printed no declaration for Todos/,
      )
      await expect(exportTypes(ANYTHING_LIST, 'python')).rejects.toThrow(
        /printed no declaration for Todos/,
      )
    }, 30_000)

    it('still exports as TypeScript, which laqi prints itself', async () => {
      const exported = await exportTypes(ANYTHING_LIST)
      expect(exported.code).toContain('Todos')
      expect(exported.code).toContain('unknown[]')
    })
  })
})

describe('native targets', () => {
  const USER = snapshotOf(
    {
      type: 'object',
      properties: { id: { type: 'integer' }, role: { enum: ['admin', 'member'] } },
      required: ['id', 'role'],
    },
    'User',
  )

  it('exports Swift as a Codable, Sendable struct by default', async () => {
    const exported = await exportTypes(USER, 'swift')

    expect(exported.code).toContain('struct User: Codable')
    expect(exported.code).toContain('Sendable')
    expect(exported.code).toContain('enum CodingKeys')
    expect(exported.code).toContain('init(')
  }, 30_000)

  it('exports Kotlin with the laqi package and kotlinx serialization by default', async () => {
    const exported = await exportTypes(USER, 'kotlin')

    expect(exported.code).toContain('package laqi.generated')
    expect(exported.code).toContain('@Serializable')
    expect(exported.code).toContain('@SerialName("admin") Admin("admin")')
  }, 30_000)

  it('exports Dart with json_serializable by default', async () => {
    const exported = await exportTypes(USER, 'dart')

    expect(exported.code).toContain('@JsonSerializable()')
    expect(exported.code).toContain('factory User.fromJson')
    expect(exported.code).toContain("part 'user.g.dart'")
  }, 30_000)

  it('forwards the Kotlin options to the printer', async () => {
    const exported = await exportTypes(USER, 'kotlin', {
      kotlin: { framework: 'jackson', packageName: 'com.acme.api' },
    })

    expect(exported.code).toContain('package com.acme.api')
    expect(exported.code).not.toContain('@Serializable')
  }, 30_000)

  it('forwards the Swift and Dart options to the printer', async () => {
    const swift = await exportTypes(USER, 'swift', {
      swift: { accessLevel: 'public', sendable: false, equatable: true },
    })
    expect(swift.code).toContain('public struct User: Codable, Equatable')
    expect(swift.code).not.toContain('Sendable')

    const dart = await exportTypes(USER, 'dart', { dart: { copyWith: true } })
    expect(dart.code).toContain('User copyWith(')
  }, 30_000)

  it('restores plain Swift types with typesOnly', async () => {
    const exported = await exportTypes(USER, 'swift', { typesOnly: true })

    expect(exported.code).toContain('struct User')
    expect(exported.code).not.toContain('Codable')
    expect(exported.code).not.toContain('CodingKeys')
    expect(exported.code).not.toContain('init(data:')
  }, 30_000)

  it('prints TypeScript byte-identically when options are passed', async () => {
    const plain = await exportTypes(OBJECT)
    const withOptions = await exportTypes(OBJECT, 'typescript', {
      typesOnly: true,
      swift: { accessLevel: 'public' },
      kotlin: { packageName: 'com.acme.api' },
      dart: { copyWith: true },
    })

    expect(withOptions).toEqual(plain)
  }, 30_000)
})

describe('what the exporter cannot express', () => {
  // The exported type accepts three numbers; the schema does not, and
  // generation does not. Anyone copying the types has to be told.
  it('reports a tuple as approximated, pointing at where it is', async () => {
    const exported = await exportTypes(TUPLE, 'python')

    expect(exported.diagnostics.map((item) => item.code)).toEqual(['export.tuple-approximated'])
    expect(exported.diagnostics[0]?.pointer).toBe('/properties/point/prefixItems')
  }, 30_000)

  it('reports it on every quicktype target, because none of them renders one', async () => {
    for (const target of ['python', 'go', 'rust']) {
      const exported = await exportTypes(TUPLE, target)
      expect(exported.diagnostics.map((item) => item.code)).toEqual(['export.tuple-approximated'])
    }
  }, 60_000)

  describe('date and time fields in Kotlin', () => {
    const STAMPED = snapshotOf(
      {
        type: 'object',
        properties: { id: { type: 'string' }, createdAt: { type: 'string', format: 'date-time' } },
        required: ['id', 'createdAt'],
      },
      'Event',
    )

    it('warns once that Kotlin maps them to java.time, pointing at the format', async () => {
      const exported = await exportTypes(STAMPED, 'kotlin')

      expect(exported.diagnostics.map((item) => item.code)).toEqual(['export.kotlin-java-time'])
      expect(exported.diagnostics[0]?.pointer).toBe('/properties/createdAt/format')
      expect(exported.diagnostics[0]?.severity).toBe('warning')
      expect(exported.diagnostics[0]?.kind).toBe('information')
      expect(exported.diagnostics[0]?.message).toBe(
        'Kotlin maps date and time fields to java.time types; Android needs minSdk 26 or core library desugaring.',
      )
    }, 30_000)

    it('ignores a format that only appears inside example data', async () => {
      const example = snapshotOf({
        type: 'object',
        properties: { name: { type: 'string', examples: [{ format: 'date-time' }] } },
      })

      expect((await exportTypes(example, 'kotlin')).diagnostics).toEqual([])
    }, 30_000)

    it('still finds a date field whose property is named like a data keyword', async () => {
      const named = snapshotOf({
        type: 'object',
        properties: { default: { type: 'string', format: 'date-time' } },
      })

      expect((await exportTypes(named, 'kotlin')).diagnostics[0]?.pointer).toBe(
        '/properties/default/format',
      )
    }, 30_000)

    it('also fires for date and time formats, and points at the first one', async () => {
      const day = snapshotOf({
        type: 'object',
        properties: { name: { type: 'string' }, day: { type: 'string', format: 'date' } },
      })
      const clock = snapshotOf({
        type: 'object',
        properties: { at: { type: 'string', format: 'time' } },
      })

      expect((await exportTypes(day, 'kotlin')).diagnostics[0]?.pointer).toBe(
        '/properties/day/format',
      )
      expect((await exportTypes(clock, 'kotlin')).diagnostics[0]?.pointer).toBe(
        '/properties/at/format',
      )
    }, 30_000)

    it('stays silent for a schema with no date format', async () => {
      const exported = await exportTypes(OBJECT, 'kotlin')
      expect(exported.diagnostics).toEqual([])

      const email = snapshotOf({
        type: 'object',
        properties: { mail: { type: 'string', format: 'email' } },
      })
      expect((await exportTypes(email, 'kotlin')).diagnostics).toEqual([])
    }, 30_000)

    it('stays silent for the other native targets, which have their own date types', async () => {
      for (const target of ['swift', 'dart']) {
        const exported = await exportTypes(STAMPED, target)
        expect(
          exported.diagnostics.map((item) => item.code),
          target,
        ).not.toContain('export.kotlin-java-time')
      }
    }, 30_000)
  })

  // TypeScript is printed by laqi, with real tuples: nothing was lost.
  it('has nothing to report for TypeScript, which laqi prints itself', async () => {
    const exported = await exportTypes(TUPLE, 'typescript')
    expect(exported.code).toContain('point: [number, number];')
    expect(exported.diagnostics).toEqual([])
  }, 30_000)

  // The snapshot describes the import. A re-export must not rewrite it.
  it('returns the export diagnostics without touching the snapshot', async () => {
    const before = JSON.stringify(TUPLE)
    await exportTypes(TUPLE)

    expect(JSON.stringify(TUPLE)).toBe(before)
    expect(TUPLE.diagnostics).toEqual([])
  }, 30_000)
})

describe('what this build can do', () => {
  it('lists the source kinds the importer actually serves', async () => {
    const listed = await capabilities()

    expect(listed.inputs).toEqual(['typescript-paste', 'json-schema', 'openapi', 'project-module'])
  }, 30_000)

  // A hand-kept list goes stale, and the failure the user sees is a target
  // that errors when picked. Every advertised target has to print.
  it('advertises only targets that print', async () => {
    const listed = await capabilities()
    expect(listed.exports.targets.length).toBeGreaterThan(5)

    const failures: string[] = []
    for (const target of listed.exports.targets) {
      try {
        await exportTypes(OBJECT, target)
      } catch (cause) {
        failures.push(`${target}: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
    }

    expect(failures).toEqual([])
  }, 120_000)
})

describe('the language catalog', () => {
  it('lists every target, sorted by display name', async () => {
    const { languages } = await capabilities()

    expect(languages).toHaveLength((await supportedLanguages()).length)
    const names = languages.map((language) => language.displayName)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
  }, 30_000)

  // A quicktype upgrade must not advertise a vanished target or hide a new one.
  it('names exactly the languages quicktype supports', async () => {
    const { languages } = await capabilities()
    const supported = await supportedLanguages()

    expect(languages.map((language) => language.name).sort()).toEqual(
      supported.map((language) => language.name).sort(),
    )
    expect(languages.map((language) => language.displayName).sort()).toEqual(
      supported.map((language) => language.displayName).sort(),
    )
  }, 30_000)

  it('gives the native targets their preset and full option list', async () => {
    const { languages } = await capabilities()
    const byName = new Map(languages.map((language) => [language.name, language]))

    const swift = byName.get('swift')!
    expect(swift.preset.typesOnly).toBe(false)
    expect(swift.preset.swift?.sendable).toBe(true)
    expect(swift.options.map((option) => option.name)).toEqual([
      'accessLevel',
      'sendable',
      'equatable',
    ])
    expect(swift.options.find((option) => option.name === 'accessLevel')).toEqual({
      name: 'accessLevel',
      type: 'string',
      values: ['internal', 'public'],
      default: 'internal',
    })

    const kotlin = byName.get('kotlin')!
    expect(kotlin.options.find((option) => option.name === 'framework')?.values).toEqual([
      'kotlinx',
      'jackson',
      'klaxon',
    ])
    expect(kotlin.options.find((option) => option.name === 'packageName')?.default).toBe(
      'laqi.generated',
    )

    const dart = byName.get('dart')!
    expect(dart.options).toEqual([{ name: 'copyWith', type: 'boolean', default: false }])
  }, 30_000)

  it('gives every other target a types-only preset and no options', async () => {
    const { languages } = await capabilities()
    const others = languages.filter(
      (language) => !['swift', 'kotlin', 'dart'].includes(language.name),
    )

    expect(others.length).toBe((await supportedLanguages()).length - 3)
    for (const language of others) {
      expect(language.preset).toEqual({ typesOnly: true })
      expect(language.options).toEqual([])
    }
  }, 30_000)

  it('hands out copies, so mutating a result cannot change the defaults', async () => {
    const first = await capabilities()
    first.languages.find((language) => language.name === 'swift')!.preset.swift!.sendable = false

    const second = await capabilities()
    expect(
      second.languages.find((language) => language.name === 'swift')!.preset.swift?.sendable,
    ).toBe(true)
    expect((await exportTypes(OBJECT, 'swift')).code).toContain('Sendable')
  }, 30_000)
})
