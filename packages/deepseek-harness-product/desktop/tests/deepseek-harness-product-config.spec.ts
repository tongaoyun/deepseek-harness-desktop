import { describe, expect, it } from 'vitest'
import { resolveDeepSeekHarnessProductConfig } from '../src/deepseek-harness-product-config.ts'

const options = { packaged: true, resourcesPath: '/installed/resources' }
const support = { heartbeatIntervalMs: 300000, reportIntervalMs: 86400000 }
const document = { version: 1, serverUrl: 'http://192.168.2.67:30081/', companyContentRefreshIntervalMs: 60000, support }
const read = (fields: object = {}) => () => JSON.stringify({ ...document, ...fields })

describe('DeepSeekHarness product configuration', () => {
  it('requires a bounded company refresh interval from main-owned configuration', () => {
    for (const interval of [1000, 60000, 3600000]) {
      expect(resolveDeepSeekHarnessProductConfig({ ...options, readFile: read({ companyContentRefreshIntervalMs: interval }) })
        .companyContentRefreshIntervalMs).toBe(interval)
    }
    for (const invalid of [undefined, 0, 999, 3600001, '60000']) {
      expect(() => resolveDeepSeekHarnessProductConfig({ ...options, readFile: read({ companyContentRefreshIntervalMs: invalid }) }))
        .toThrow('companyContentRefreshIntervalMs')
    }
  })
  it('requires bounded main-owned support intervals in the product resource', () => {
    expect(resolveDeepSeekHarnessProductConfig({ ...options, readFile: read() }).support).toEqual(support)
    for (const invalid of [undefined, { ...support, heartbeatIntervalMs: 59999 },
      { ...support, reportIntervalMs: 200000 }, { ...support, reportIntervalMs: 86400001 }, { ...support, unexpected: true }]) {
      expect(() => resolveDeepSeekHarnessProductConfig({ ...options, readFile: read({ support: invalid }) }))
        .toThrow('support')
    }
  })
  it('reads the packaged resource and ignores process overrides', () => {
    const reads: string[] = []
    const result = resolveDeepSeekHarnessProductConfig({
      ...options,
      environment: { DEEPSEEK_HARNESS_SERVER_URL: 'https://untrusted.example.test' },
      readFile: (path) => { reads.push(path); return read()() },
    })
    expect(result.serverUrl).toBe('http://192.168.2.67:30081')
    expect(reads).toEqual(['/installed/resources/deepseek-harness/product.json'])
  })

  it('allows development to override only the server origin while retaining resource policies', () => {
    const reads: string[] = []
    const result = resolveDeepSeekHarnessProductConfig({
      packaged: false,
      resourcesPath: '/unused',
      environment: { DEEPSEEK_HARNESS_SERVER_URL: 'https://deepseek-harness.example.test' },
      readFile: (path) => { reads.push(path); return read({ serverUrl: undefined })() },
    })
    expect(result.serverUrl).toBe('https://deepseek-harness.example.test')
    expect(result.support).toEqual(support)
    expect(reads).toHaveLength(1)
    expect(reads[0]).toMatch(/\/resources\/product\.json$/)
  })

  it('keeps file policy defaults when the section is omitted', () => {
    const defaults = resolveDeepSeekHarnessProductConfig({ ...options, readFile: read() })
    const changed = resolveDeepSeekHarnessProductConfig({ ...options, readFile: read({ libraryFiles: { maxTransfers: 2 } }) })
    expect(changed.libraryFiles).toEqual({ ...defaults.libraryFiles, maxTransfers: 2 })
  })

  it.each([null, [], { unexpected: 1 }, { toString: 1 }, { maxTransfers: 0 }, { maxTransfers: 65 },
    { uploadMaxBytes: 1.5 }, { previewMaxBytes: 2 ** 31 }, { fileRequestTimeoutMs: 1_800_001 },
    { transferLifetimeMs: '60000' }].map(libraryFiles => ({ libraryFiles })))('rejects invalid file policy %# before starting the workspace', ({ libraryFiles }) => {
    expect(() => resolveDeepSeekHarnessProductConfig({ ...options, readFile: read({ libraryFiles }) })).toThrow()
  })

  it.each(['missing', 'malformed'])('reports an unreadable %s resource before starting the workspace', (kind) => {
    const cause = new Error('missing resource')
    expect(() => resolveDeepSeekHarnessProductConfig({ ...options, readFile: () => {
      if (kind === 'missing') throw cause
      return '{invalid'
    } })).toThrow('unable to read /installed/resources/deepseek-harness/product.json')
  })

  it.each([
    [{ unexpected: true }, 'Unrecognized key'],
    [{ version: 2, serverUrl: 'https://deepseek-harness.example.test' }, 'schema version 1'],
    [{ version: 1, serverUrl: 'file:///tmp/server' }, 'HTTP(S) origin'],
    [{ version: 1, serverUrl: 'https://deepseek-harness.example.test/api' }, 'HTTP(S) origin'],
    [{ version: 1, serverUrl: 'https://user:secret@deepseek-harness.example.test' }, 'HTTP(S) origin'],
  ])('rejects invalid packaged configuration %#', (fields, message) => {
    expect(() => resolveDeepSeekHarnessProductConfig({
      ...options,
      readFile: read(fields),
    })).toThrow(message)
  })
})
