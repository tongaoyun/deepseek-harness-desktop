import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { publishLatestInstallers, publishPackageMirror } from '../scripts/package-mirror.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'harness-package-mirror-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const files = await Promise.all(['desktop.exe', 'desktop-arm64.zip', 'nightly.yml', 'nightly-mac.yml'].map(async name => {
    const bytes = Buffer.from(name)
    const path = join(root, name)
    await writeFile(path, bytes)
    return { name, path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
  }))
  const stored = new Map()
  const uploaded = []
  const client = {
    request: async () => [...stored.keys()].map(name => ({ name })),
    response: async (url, options) => {
      const name = new URL(url).pathname.split('/').at(-1)
      assert.equal(options.method, 'PUT')
      assert.match(url, /^http:\/\/internal.test\/api\/packages\/company\/generic\/desktop\/1.2.3\//u)
      const chunks = []
      for await (const chunk of options.body) chunks.push(chunk)
      if (name.startsWith('nightly')) for (const file of files.filter(file => file.name.endsWith('.exe') || file.name.endsWith('.zip'))) assert.ok(stored.has(file.name))
      stored.set(name, Buffer.concat(chunks))
      uploaded.push(name)
      return new Response(null, { status: 201 })
    },
  }
  const options = { packageUrl: 'http://public.test/gitea/api/packages/company/generic/desktop/',
    fetchImpl: async (url, request) => {
      assert.equal(request.headers, undefined)
      assert.equal(request.redirect, 'error')
      const name = new URL(url).pathname.split('/').at(-1)
      return new Response(stored.get(name), { status: stored.has(name) ? 200 : 404 })
    } }
  return { files, stored, uploaded, client, options, release: { version: '1.2.3', files } }
}

test('publishes both supported platforms before feeds, verifies anonymous bytes and resumes without writes', async t => {
  const f = await fixture(t)
  await publishPackageMirror(f.release, f.client, 'http://internal.test/api/v1', f.options)
  assert.equal(f.uploaded.length, f.files.length)
  f.uploaded.length = 0
  await publishPackageMirror(f.release, f.client, 'http://internal.test/api/v1', f.options)
  assert.equal(f.uploaded.length, 0)
})

test('rejects corrupt or inaccessible existing files instead of overwriting them', async t => {
  for (const failure of ['corrupt', 'unauthorized']) {
    const f = await fixture(t)
    for (const file of f.files) f.stored.set(file.name, Buffer.from(file.name))
    if (failure === 'corrupt') f.stored.set('desktop.exe', Buffer.from('incorrect'))
    else f.options.fetchImpl = async () => new Response(null, { status: 401 })
    await assert.rejects(publishPackageMirror(f.release, f.client, 'http://internal.test/api/v1', f.options), failure === 'corrupt' ? /checksum/u : /401/u)
    assert.equal(f.uploaded.length, 0)
  }
})

test('stops when an unexpected file or uncertain upload is encountered and reconciles before another write', async t => {
  const f = await fixture(t)
  f.stored.set('unlisted.exe', Buffer.from('unknown'))
  await assert.rejects(publishPackageMirror(f.release, f.client, 'http://internal.test/api/v1', f.options), /unexpected/u)
  assert.equal(f.uploaded.length, 0)
  f.stored.clear()
  f.client.response = async () => { throw new Error('uncertain upload') }
  await assert.rejects(publishPackageMirror(f.release, f.client, 'http://internal.test/api/v1', f.options), /uncertain/u)
  assert.equal(f.stored.size, 0)
})

test('rejects invalid API and mirror configuration before contacting authenticated storage', async t => {
  const f = await fixture(t)
  f.client.request = async () => { assert.fail('Invalid configuration must not reach storage') }
  for (const base of ['http://internal.test/not-api', 'http://internal.test/api/v1?token=x', 'http://user:password@internal.test/api/v1']) {
    await assert.rejects(publishPackageMirror(f.release, f.client, base, f.options), /API base/u)
  }
  for (const packageUrl of ['file:///api/packages/company/generic/desktop/',
    'http://user:password@public.test/api/packages/company/generic/desktop/',
    `${f.options.packageUrl}?token=x`]) {
    await assert.rejects(publishPackageMirror(f.release, f.client, 'http://internal.test/api/v1', { ...f.options, packageUrl }), /identity/u)
  }
})

test('offers only the newest unsigned installers without login and never moves backwards', async t => {
  const root = await mkdtemp(join(tmpdir(), 'harness-latest-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const stored = new Map()
  const calls = []
  let corrupt = false
  const nameOf = url => new URL(url).pathname.split('/').at(-1)
  const client = {
    request: async () => [...stored.keys()].map(name => ({ name })),
    response: async (url, { method = 'GET', body } = {}) => {
      assert.ok(url.startsWith('http://internal.test/api/packages/instudio/generic/deepseek-harness-desktop-latest/unsigned/'))
      const name = nameOf(url)
      if (method !== 'GET') calls.push(`${method} ${name}`)
      if (method === 'PUT') {
        assert.ok(!stored.has(name))
        stored.set(name, typeof body === 'string' ? Buffer.from(body) : Buffer.concat(await Array.fromAsync(body)))
      } else if (method === 'DELETE') stored.delete(name)
      else if (!stored.has(name)) throw Object.assign(new Error('missing'), { status: 404 })
      else return new Response(stored.get(name))
      return new Response(null, { status: 201 })
    },
  }
  const fetchImpl = async (url, request) => {
    assert.equal(request.headers, undefined)
    return new Response(corrupt ? 'incorrect' : stored.get(nameOf(url)))
  }
  const publish = async version => {
    calls.length = 0
    const files = await Promise.all(['win-x64-unsigned.exe', 'win-x64-unsigned.exe.blockmap', 'mac-arm64-unsigned.dmg'].map(async (suffix) => {
      const name = `deepseek-harness-${version}-${suffix}`
      const path = join(root, name)
      await writeFile(path, name)
      return { name, path, size: name.length, sha256: createHash('sha256').update(name).digest('hex') }
    }))
    return publishLatestInstallers({ version, files }, client, 'http://internal.test/api/v1', { fetchImpl })
  }
  const contents = version => [`deepseek-harness-${version}-mac-arm64-unsigned.dmg`, `deepseek-harness-${version}-win-x64-unsigned.exe`, 'latest.json']
  const [first, second, broken] = ['0.4.0-alpha.1.20261225.99.1', '0.4.0-alpha.1.20261225.134.1', '0.4.0-alpha.1.20261225.135.1']
  await publish(first)
  const links = await publish(second)
  assert.deepEqual([...stored.keys()].sort(), contents(second))
  assert.equal(JSON.parse(stored.get('latest.json')).version, second)
  assert.ok(links.every(link => link.startsWith('http://www.instudio.me:6206/traefik/gitea/api/packages/instudio/generic/deepseek-harness-desktop-latest/unsigned/deepseek-harness-')))
  assert.equal((await publish(second)).length, 2)
  assert.deepEqual(calls, [])
  assert.deepEqual(await publish(first), [])
  assert.deepEqual(calls, [])
  corrupt = true
  await assert.rejects(publish(broken), /checksum/u)
  assert.equal(JSON.parse(stored.get('latest.json')).version, second)
  assert.ok(contents(second).every(name => stored.has(name)))
})
