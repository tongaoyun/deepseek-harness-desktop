import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LATEST_VERSION_PATH, publishLatestVersion } from '../scripts/package-mirror.mjs'
import { apiClient } from '../scripts/release-api.mjs'

test('advances the desktop update pointer without moving it backwards', async () => {
  const base = 'http://gitea.test/api/v1'
  const calls = []
  let stored
  const client = apiClient(base, 'token fixture', { fetchImpl: async (url, { method = 'GET', body }) => {
    assert.equal(url, `http://gitea.test${LATEST_VERSION_PATH}`)
    calls.push(method)
    if (method === 'GET') return stored === undefined ? new Response('', { status: 404 }) : new Response(stored)
    if (method === 'PUT' && stored !== undefined) return new Response('', { status: 409 })
    stored = method === 'PUT' ? body : undefined
    return new Response(null, { status: method === 'PUT' ? 201 : 204 })
  } })
  const publish = async version => { calls.length = 0; await publishLatestVersion(version, client, base); return JSON.parse(stored).version }
  assert.equal(await publish('0.4.0-alpha.1.20261225.99.1'), '0.4.0-alpha.1.20261225.99.1')
  assert.equal(await publish('0.4.0-alpha.1.20261225.134.1'), '0.4.0-alpha.1.20261225.134.1')
  assert.deepEqual(calls, ['GET', 'DELETE', 'PUT', 'GET'])
  for (const version of ['0.4.0-alpha.1.20261225.134.1', '0.4.0-alpha.1.20261225.99.1']) {
    assert.equal(await publish(version), '0.4.0-alpha.1.20261225.134.1')
    assert.deepEqual(calls, ['GET'])
  }
})
