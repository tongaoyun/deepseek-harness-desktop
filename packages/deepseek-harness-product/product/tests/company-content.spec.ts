import { contentIndex, expertFiles, versionRef } from './content-fixtures.ts'
import { describe, expect, it } from 'vitest'
import { companyContentIndex, companyContentRelease, contentDigest } from '../src/company-content.ts'

const markdown = Buffer.from('---\nname: orders\ndescription: 查询公司订单\n---\n使用现有 MCP 查询订单。').toString('base64')
const files = expertFiles('orders')
const release = (data: Record<string, string> = files) => ({ version: '1.0.0', sha256: contentDigest(data), files: data })

describe('company native content', () => {
  it('verifies catalog metadata without rewriting the published digest inputs', () => {
    const resource = { ...versionRef('experts/orders', expertFiles('orders')), catalog: { name: ' 订单顾问 ', division: '\u00a0operations\u00a0' } }
    const index = contentIndex('1.0.0', [resource])
    expect(companyContentIndex(index)).toEqual(index)
    expect(() => companyContentIndex({ ...index, resources: [{ ...resource, catalog: { name: resource.catalog.name.trim(), division: resource.catalog.division } }] })).toThrow('索引校验失败')
  })
  it('filters unconsumed namespaces after verifying the full server digest', () => {
    const expert = versionRef('experts/orders', files)
    const ignored = { ...expert, resourceKey: 'skills/old-orders' }
    const index = contentIndex('1.0.0', [expert, ignored])
    expect(companyContentIndex(index)?.resources).toEqual([expert])
    expect(() => companyContentIndex({ ...index, resources: [expert] })).toThrow('索引校验失败')
    expect(() => companyContentRelease(release({ 'skills/old-orders/SKILL.md': markdown }))).toThrow('非法路径')
  })
  it('accepts standard files and a canonical digest, and represents an unpublished company explicitly', () => {
    expect(companyContentRelease(release())).toEqual(release())
    expect(companyContentRelease(null).files).toEqual({})
  })
  it.each(['orders', 'company-orders'])('preserves AgentSpec identifiers and complete package resources: %s', (name) => {
    const data = { ...expertFiles(name, 'Literal instructions'), [`experts/${name}/references/中文.txt`]: Buffer.from('参考资料').toString('base64'),
      [`experts/${name}/assets/template.bin`]: Buffer.from([0, 255, 17]).toString('base64') }
    expect(companyContentRelease(release(data)).files).toEqual(data)
    expect(() => companyContentRelease(release({ ...data, [`experts/${name}/config/SOUL.md`]: '' }))).toThrow('专家说明无效')
    expect(() => companyContentRelease(release({ ...data, [`experts/${name}/manifest.json`]: Buffer.from('{"worker":{"suggested_name":"wrong"},"description":"Orders"}').toString('base64') }))).toThrow()
  })
  it.each(['experts/orders/../../private', 'experts/orders/CON.txt', 'experts/orders/x.', 'experts/orders/.hidden/../x', 'experts/engineering/orders--invalid.md', 'skills/orders--invalid/config/SOUL.md', 'skills/orders-/config/SOUL.md'])('rejects unsafe paths: %s', (path) => {
    const data = { ...files, [path]: markdown }
    expect(() => companyContentRelease(release(data))).toThrow()
  })
  it.each([
    'references/订单?.md', 'assets/template*.xlsx', 'assets/"模板".txt', 'references/<订单>.md',
    'references/订单|库存.md', 'assets/template.xlsx ', 'references /说明.md', 'assets/目录?/模板.bin',
  ])('rejects nonportable expert resource paths: %s', (path) => {
    for (const [root, entries] of [['experts/orders', files]] as const) {
      const data = { ...entries, [`${root}/${path}`]: markdown }
      expect(() => companyContentRelease(release(data))).toThrow('非法路径')
    }
  })
  it('preserves Unicode and interior spaces in portable resource names', () => {
    const data = { ...files,
      'experts/orders/references/订单 资料/核对 说明.md': markdown,
      'experts/orders/assets/订单 模板.xlsx': Buffer.from([0, 255]).toString('base64') }
    expect(companyContentRelease(release(data)).files).toEqual(data)
  })
  it.each([
    ['assets/caf\u00e9.txt', 'assets/cafe\u0301.txt'],
    ['assets/caf\u00e9/one.txt', 'assets/cafe\u0301/two.txt'],
    ['assets/caf\u00e9', 'assets/cafe\u0301/two.txt'],
  ])('rejects canonically equivalent file and directory names: %s, %s', (left, right) => {
    for (const [root, entries] of [['experts/orders', files]] as const) {
      for (const paths of [[left, right], [right, left]]) {
        const data = { ...entries, ...Object.fromEntries(paths.map(path => [`${root}/${path}`, markdown])) }
        expect(() => companyContentRelease(release(data))).toThrow()
      }
    }
  })
  it.each(['caf\u00e9', 'cafe\u0301'])('preserves an unambiguous Unicode spelling and its digest: %s', (name) => {
    const data = { ...files, [`experts/orders/assets/${name}/one.txt`]: markdown,
      [`experts/orders/assets/${name}/two.txt`]: markdown }
    expect(companyContentRelease(release(data))).toEqual(release(data))
  })
  it('rejects corrupted bytes, missing entry documents, and case collisions', () => {
    expect(() => companyContentRelease({ ...release(), sha256: '0'.repeat(64) })).toThrow()
    expect(() => companyContentRelease(release({ 'experts/orders/file.txt': markdown }))).toThrow()
    expect(() => companyContentRelease(release({ ...files, 'experts/orders/file.txt': 'not base64!' }))).toThrow()
  })
  it.each(['experts/orders/assets', 'experts/orders/Assets'])(
    'rejects a file that is also a resource directory before installation: %s', (parent) => {
      const data = { ...files, [parent]: Buffer.from('file').toString('base64'),
        'experts/orders/assets/policy.txt': Buffer.from('policy').toString('base64') }
      expect(() => companyContentRelease(release(data))).toThrow('文件或目录名称冲突')
    },
  )
  it.each([
    ['assets/Policies/one.txt', 'assets/policies/two.txt'],
    ['Assets/one.txt', 'assets/two.txt'],
  ])('rejects differently cased aliases of the same resource directory: %s, %s', (left, right) => {
    const data = { ...files, [`experts/orders/${left}`]: markdown, [`experts/orders/${right}`]: markdown }
    expect(() => companyContentRelease(release(data))).toThrow('文件或目录名称冲突')
  })
  it('accepts consistently cased shared resource directories', () => {
    const data = { ...files, 'experts/orders/Assets/one.txt': markdown, 'experts/orders/Assets/two.txt': markdown }
    expect(companyContentRelease(release(data)).files).toEqual(data)
  })
})

it('rejects missing responses and native entries that would be silently ignored', () => {
  expect(() => companyContentRelease(undefined)).toThrow()
  expect(() => companyContentRelease(release({ 'experts/a/orders.md': markdown, 'experts/b/orders.md': markdown }))).toThrow()
})
