import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { COOLDOWN_MS, DAILY_LIMIT, Quota } from './quota.js'

const fresh = () => new Quota(join(mkdtempSync(join(tmpdir(), 'quota-')), 'quota.json'))
// 2026-12-11 10:00 Beijing
const T = Date.UTC(2026, 11, 11, 2)

test('a second turn within the cooldown is refused, told once per window', () => {
  const q = fresh()
  assert.deepEqual(q.take('a', T), { ok: true, left: DAILY_LIMIT - 1 })
  assert.partialDeepStrictEqual(q.take('a', T + 1000), { ok: false, reason: 'cooldown', waitMs: COOLDOWN_MS - 1000, notify: true })
  assert.partialDeepStrictEqual(q.take('a', T + 2000), { ok: false, reason: 'cooldown', notify: false })
  assert.equal(q.take('b', T + 2000).ok, true)
  assert.equal(q.take('a', T + COOLDOWN_MS).ok, true)
  assert.partialDeepStrictEqual(q.take('a', T + COOLDOWN_MS + 1), { reason: 'cooldown', notify: true })
})

test('the daily limit survives a new instance and resets at Beijing midnight', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'quota-')), 'quota.json')
  let t = T
  for (let i = 0; i < DAILY_LIMIT; i++, t += COOLDOWN_MS) assert.equal(new Quota(file).take('a', t).ok, true)
  assert.partialDeepStrictEqual(new Quota(file).take('a', t), { ok: false, reason: 'daily', notify: true })
  assert.partialDeepStrictEqual(new Quota(file).take('a', t + COOLDOWN_MS), { reason: 'daily', notify: false })
  // 00:00 Beijing next day is 16:00 UTC today.
  assert.equal(new Quota(file).take('a', Date.UTC(2026, 11, 11, 16)).ok, true)
})

test('the cooldown holds across Beijing midnight', () => {
  const q = fresh()
  const midnight = Date.UTC(2026, 11, 11, 16)
  assert.equal(q.take('a', midnight - 30_000).ok, true)
  assert.equal(q.take('b', midnight + 5_000).ok, true)
  assert.equal(q.take('a', midnight + 5_000).ok, false)
})
