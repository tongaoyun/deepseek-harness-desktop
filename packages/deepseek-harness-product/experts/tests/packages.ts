import { mkdtempSync } from 'node:fs'
import { rm, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, onTestFinished } from 'vitest'
import { ExpertPackageStore } from '../src/expert-packages.ts'
import { contentIndex, expertFiles, versionRef } from '../../product/tests/content-fixtures.ts'
const stores = new Map<string, ExpertPackageStore>()
export function testPackageStore(): ExpertPackageStore {
  const id = expect.getState().currentTestName!
  let store = stores.get(id)
  if (!store) {
    const root = mkdtempSync(join(tmpdir(), 'personal-agentspec-'))
    store = new ExpertPackageStore(async () => root); stores.set(id, store)
    onTestFinished(async () => { stores.delete(id); await rm(root, { recursive: true, force: true }) })
  }
  return store
}
export async function writeTestExpert(root: string, id: string, soul: string, description?: string,
  manifest?: Record<string, unknown>) {
  const files = expertFiles(id, soul, description, manifest)
  await mkdir(join(root, id, 'config'), { recursive: true })
  for (const [path, encoded] of Object.entries(files)) {
    await writeFile(join(root, path.slice('experts/'.length)), Buffer.from(encoded, 'base64'))
  }
  return files
}

export async function writeExpertCatalog(root: string, entries: readonly {
  id: string
  name: string
  description: string
  soul: string
}[]) {
  const resources = []
  for (const { id, name, description, soul } of entries) {
    const files = await writeTestExpert(root, id, soul, description, { name, category: 'engineering' })
    const ref = versionRef('experts/' + id, files)
    resources.push({ ...ref, name, description })
  }
  await writeFile(join(root, '..', 'catalog.json'), JSON.stringify(contentIndex('1.0.0', resources)))
}

export async function emptyCompanySource() {
  const root = mkdtempSync(join(tmpdir(), 'company-content-fixture-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const { installCompanyContent } = await import('../../desktop/src/company-content.ts')
  const roots = await installCompanyContent(root, 'employee-test', null, new AbortController().signal)
  return { read: async () => roots, forSession: async () => roots, refresh: async () => {},
    expertVersion: async () => { throw new Error('Unexpected exact expert version read') } }
}
