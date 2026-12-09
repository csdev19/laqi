import { describe, expect, it } from 'vitest'
import { NATIVE_PRESETS, printTypes, supportedLanguages } from './print-types'
import { primitive, type Shape } from './shape'

const user: Shape = {
  kind: 'object',
  fields: [
    { name: 'id', shape: primitive('integer'), optional: false },
    { name: 'nick', shape: primitive('string'), optional: true },
    {
      name: 'tags',
      shape: { kind: 'array', items: { kind: 'literals', values: ['a', 'b'] } },
      optional: false,
    },
    {
      name: 'address',
      shape: {
        kind: 'object',
        fields: [{ name: 'street', shape: primitive('string'), optional: false }],
      },
      optional: false,
    },
  ],
}

describe('printTypes', () => {
  it('emits a TypeScript interface with named nested types, no index signature', async () => {
    const { code } = await printTypes(user, { typeName: 'User' })
    expect(code).toContain('export interface User')
    expect(code).toContain('nick?')
    expect(code).toContain('Address')
    expect(code).not.toContain('[property: string]')
  })

  it('emits Zod schemas when asked', async () => {
    const { code, language } = await printTypes(user, { typeName: 'User', lang: 'typescript-zod' })
    expect(language).toBe('typescript-zod')
    expect(code).toContain('z.object')
    expect(code).toContain('z.enum')
  })

  it('rejects an unknown language naming the real ones', async () => {
    await expect(printTypes(user, { typeName: 'User', lang: 'cobol' })).rejects.toThrow(/cobol/)
  })

  it('degrades a tuple to a union-typed array instead of crashing or losing the field (quicktype has no per-position tuple rendering — see the comment on printTypesEffect)', async () => {
    const boxed: Shape = {
      kind: 'object',
      fields: [
        {
          name: 'pair',
          shape: { kind: 'tuple', items: [primitive('string'), primitive('number')] },
          optional: false,
        },
      ],
    }
    const { code } = await printTypes(boxed, { typeName: 'Box' })
    expect(code).toContain('export interface Box')
    expect(code).toMatch(/pair/)
    // Not a crash, not an empty/omitted field — some array-ish, union-ish
    // rendering of both element types is present.
    expect(code).toMatch(/number/)
    expect(code).toMatch(/string/)
  })

  // Plan 6 audit, finding 8: a `[]` body is `array<unknown>`, which
  // quicktype prints as nothing — no declaration, no error — so Copy types
  // put an empty string on the clipboard with a 200.
  describe('a root quicktype cannot name', () => {
    const emptyBody: Shape = { kind: 'array', items: { kind: 'unknown' } }

    it('fails with a message instead of printing an empty string', async () => {
      await expect(printTypes(emptyBody, { typeName: 'Todos' })).rejects.toThrow(
        /printed no declaration for Todos.*empty array/s,
      )
    }, 30_000)

    it('fails the same way where quicktype prints only an import line', async () => {
      await expect(
        printTypes(emptyBody, { typeName: 'Todos', lang: 'typescript-zod' }),
      ).rejects.toThrow(/printed no declaration for Todos/)
    }, 30_000)

    // Swift and Kotlin name this root (a usage comment, a `typealias`) even as plain types,
    // so only Dart's serializable preset (a `part 'todos.g.dart'` line) newly
    // slipped past the guard.
    it('fails for the Dart serializable preset, whose part line contains the name', async () => {
      await expect(printTypes(emptyBody, { typeName: 'Todos', lang: 'dart' })).rejects.toThrow(
        /printed no declaration for Todos/,
      )
    }, 30_000)

    it.each(['swift', 'kotlin'])(
      'keeps %s, which names this root even as plain types, accepted',
      async (lang) => {
        const plain = await printTypes(emptyBody, { typeName: 'Todos', lang, typesOnly: true })
        const preset = await printTypes(emptyBody, { typeName: 'Todos', lang })
        expect(plain.code).toContain('Todos')
        expect(preset.code).toContain('Todos')
      },
      30_000,
    )

    it('still prints an array of objects at the root', async () => {
      const shape: Shape = {
        kind: 'array',
        items: {
          kind: 'object',
          fields: [
            { name: 'id', shape: primitive('integer'), optional: false },
            { name: 'name', shape: primitive('string'), optional: false },
          ],
        },
      }
      const { code } = await printTypes(shape, { typeName: 'Users' })
      expect(code).toContain('id')
      expect(code).toContain('name')
    }, 30_000)

    it('still prints an empty array nested inside an object', async () => {
      const shape: Shape = {
        kind: 'object',
        fields: [{ name: 'items', shape: emptyBody, optional: false }],
      }
      const { code } = await printTypes(shape, { typeName: 'Todos' })
      expect(code).toContain('Todos')
      expect(code).toContain('items')
    }, 30_000)
  })

  it('smoke-emits every advertised language', async () => {
    // Deep assertions only for TS and Zod; the rest must at least emit
    // non-empty code without throwing.
    for (const { name } of await supportedLanguages()) {
      const { code } = await printTypes(user, { typeName: 'User', lang: name })
      expect(code.length, name).toBeGreaterThan(20)
    }
  }, 120_000)
})

const roles: Shape = {
  kind: 'object',
  fields: [
    { name: 'id', shape: primitive('integer'), optional: false },
    { name: 'role', shape: { kind: 'literals', values: ['admin', 'member'] }, optional: false },
  ],
}

describe('native presets', () => {
  it('prints Swift as a Codable, Sendable struct with CodingKeys and an initializer', async () => {
    const { code } = await printTypes(user, { typeName: 'User', lang: 'swift' })
    expect(code).toContain('struct User: Codable')
    expect(code).toContain('Sendable')
    expect(code).toContain('enum CodingKeys')
    expect(code).toContain('init(')
    expect(code).toContain('init(data: Data)')
  }, 30_000)

  it('treats the swift4 alias exactly like swift', async () => {
    const { code } = await printTypes(user, { typeName: 'User', lang: 'swift4' })
    expect(code).toContain('struct User: Codable')
  }, 30_000)

  it('prints Kotlin with the laqi package, @Serializable and @SerialName enum entries', async () => {
    const { code } = await printTypes(roles, { typeName: 'User', lang: 'kotlin' })
    expect(code).toContain('package laqi.generated')
    expect(code).toContain('@Serializable')
    expect(code).toContain('@SerialName("admin") Admin("admin")')
  }, 30_000)

  it('prints Dart with json_serializable annotations, fromJson and the generated part', async () => {
    const { code } = await printTypes(user, { typeName: 'User', lang: 'dart' })
    expect(code).toContain('@JsonSerializable()')
    expect(code).toContain('factory User.fromJson')
    expect(code).toContain("part 'user.g.dart'")
  }, 30_000)

  it('exposes the preset table through the CodegenOptions namespace', () => {
    expect(NATIVE_PRESETS).toHaveProperty('swift')
    expect(NATIVE_PRESETS).toHaveProperty('kotlin')
    expect(NATIVE_PRESETS).toHaveProperty('dart')
  })

  describe('typesOnly', () => {
    it('restores plain Swift types and ignores the per-language options', async () => {
      const { code } = await printTypes(user, {
        typeName: 'User',
        lang: 'swift',
        typesOnly: true,
        swift: { accessLevel: 'public', equatable: true },
      })
      expect(code).toContain('struct User')
      expect(code).not.toContain('Codable')
      expect(code).not.toContain('CodingKeys')
      expect(code).not.toContain('init(data:')
      expect(code).not.toContain('public struct')
    }, 30_000)

    it('restores plain Kotlin and Dart types', async () => {
      const kotlin = await printTypes(roles, { typeName: 'User', lang: 'kotlin', typesOnly: true })
      expect(kotlin.code).not.toContain('@Serializable')
      const dart = await printTypes(user, { typeName: 'User', lang: 'dart', typesOnly: true })
      expect(dart.code).not.toContain('fromJson')
      expect(dart.code).not.toContain('@JsonSerializable')
    }, 30_000)
  })

  describe('per-language options', () => {
    it('makes a Swift struct public', async () => {
      const { code } = await printTypes(user, {
        typeName: 'User',
        lang: 'swift',
        swift: { accessLevel: 'public' },
      })
      expect(code).toContain('public struct User')
    }, 30_000)

    it('drops Sendable when sendable is false', async () => {
      const { code } = await printTypes(user, {
        typeName: 'User',
        lang: 'swift',
        swift: { sendable: false },
      })
      expect(code).toContain('struct User: Codable')
      expect(code).not.toContain('Sendable')
    }, 30_000)

    it('adds Equatable when equatable is true', async () => {
      const { code } = await printTypes(user, {
        typeName: 'User',
        lang: 'swift',
        swift: { sendable: false, equatable: true },
      })
      expect(code).toContain('Codable, Equatable')
    }, 30_000)

    it('keeps the other Swift defaults when only one option is given', async () => {
      const { code } = await printTypes(user, {
        typeName: 'User',
        lang: 'swift',
        swift: { equatable: false },
      })
      expect(code).toContain('Sendable')
      expect(code).toContain('enum CodingKeys')
    }, 30_000)

    it('renders Kotlin with jackson and a custom package', async () => {
      const { code } = await printTypes(roles, {
        typeName: 'User',
        lang: 'kotlin',
        kotlin: { framework: 'jackson', packageName: 'com.acme.api' },
      })
      expect(code).toContain('package com.acme.api')
      expect(code).not.toContain('@Serializable')
      expect(code).toContain('jackson')
    }, 30_000)

    it('adds copyWith to Dart', async () => {
      const { code } = await printTypes(user, {
        typeName: 'User',
        lang: 'dart',
        dart: { copyWith: true },
      })
      expect(code).toContain('User copyWith(')
    }, 30_000)

    it('keeps quicktype rejection of an invalid access level', async () => {
      await expect(
        printTypes(user, {
          typeName: 'User',
          lang: 'swift',
          swift: { accessLevel: 'private' as never },
        }),
      ).rejects.toThrow(/Unknown value private for option access-level/)
    }, 30_000)
  })

  describe('targets that are not native', () => {
    it('ignores every option and prints exactly what it printed without them', async () => {
      const plain = await printTypes(user, { typeName: 'User', lang: 'python' })
      const withOptions = await printTypes(user, {
        typeName: 'User',
        lang: 'python',
        swift: { accessLevel: 'public' },
        kotlin: { packageName: 'com.acme.api' },
        dart: { copyWith: true },
      })
      expect(withOptions.code).toBe(plain.code)
    }, 30_000)

    it('prints TypeScript byte-identically with options passed', async () => {
      const plain = await printTypes(user, { typeName: 'User' })
      const withOptions = await printTypes(user, {
        typeName: 'User',
        typesOnly: true,
        swift: { accessLevel: 'public' },
        kotlin: { framework: 'jackson' },
        dart: { copyWith: true },
      })
      expect(withOptions.code).toBe(plain.code)
    }, 30_000)
  })
})

describe('supportedLanguages', () => {
  it('advertises the well-known ones', async () => {
    const names = (await supportedLanguages()).map((l) => l.name)
    for (const expected of [
      'typescript',
      'typescript-zod',
      'swift',
      'kotlin',
      'dart',
      'python',
      'go',
    ]) {
      expect(names).toContain(expected)
    }
  })
})
