import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { expect, test } from 'vitest'

const src = resolve(import.meta.dirname, '../../src')
const importSpecifier = /(?:\bfrom\s+|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g

function forbiddenImports(layer: string, allowed: string[]): string[] {
  const files = readdirSync(join(src, layer), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .map((file) => join(src, layer, file))
  expect(files).not.toEqual([])

  return files.flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(importSpecifier)]
      .map((match) => match[1]!)
      .filter((specifier) => {
        if (!specifier.startsWith('.')) return true
        const target = relative(src, resolve(dirname(file), specifier))
        return !allowed.some((directory) => target.startsWith(`${directory}/`))
      })
      .map((specifier) => `${relative(src, file)} imports ${specifier}`),
  )
}

test('the domain imports nothing outside the domain', () => {
  expect(forbiddenImports('domain', ['domain'])).toEqual([])
})

test('the application imports only the domain and itself', () => {
  expect(forbiddenImports('application', ['application', 'domain'])).toEqual([])
})

test('only Drizzle repositories and database infrastructure import the database driver', () => {
  const databaseInfrastructure = new Set([
    'main.ts',
    'infrastructure/postgres/in-transaction.ts',
    'infrastructure/postgres/migrate.ts',
    'infrastructure/postgres/rethrow-driver-error.ts',
    'infrastructure/postgres/schema.ts',
  ])
  const drizzleRepository = /^infrastructure\/postgres\/(?:[^/]+\/)*repositories\/drizzle-[^/]+-repository\.ts$/
  const databaseDriver = /^(drizzle-orm|pg|pg-types)(\/|$)/
  const offenders = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map((file) => file.replaceAll('\\', '/'))
    .filter((file) => file.endsWith('.ts'))
    .filter((file) => !databaseInfrastructure.has(file) && !drizzleRepository.test(file))
    .filter((file) => {
      const imports = readFileSync(join(src, file), 'utf8').matchAll(importSpecifier)
      return [...imports].some(([, specifier]) => databaseDriver.test(specifier!))
    })

  expect(offenders).toEqual([])
})
