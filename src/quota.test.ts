import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  COOLDOWN_MS,
  DAILY_LIMIT,
  FOLLOW_UP_GAP_MS,
  FRIEND_DAILY_LIMIT,
  Quota,
  SESSION_FOLLOW_UPS,
  SESSION_MS,
} from './quota.js'
import { openStateDb } from './state.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const tempFile = () => join(mkdtempSync(join(tmpdir(), 'quota-')), 'state.db')
const fresh = () => new Quota(openStateDb(':memory:'))
// 2026-12-11 10:00 Beijing
const T = Date.UTC(2026, 11, 11, 2)

/** Spend one whole session: the wake and every follow-up, then wait out the session. */
function session(q: Quota, id: string, t: number, limit?: number): number {
  assert.equal(q.take(id, t, limit).ok, true)
  for (let i = 1; i <= SESSION_FOLLOW_UPS; i++) assert.equal(q.take(id, t + i * FOLLOW_UP_GAP_MS, limit).ok, true)
  return t + SESSION_MS
}

test('a session is a wake plus three follow-ups, and costs one', () => {
  const q = fresh()
  assert.deepEqual(q.take('a', T), { ok: true, left: DAILY_LIMIT - 1, followUp: false })
  for (let i = 1; i <= SESSION_FOLLOW_UPS; i++) {
    assert.deepEqual(q.take('a', T + i * FOLLOW_UP_GAP_MS), { ok: true, left: DAILY_LIMIT - 1, followUp: true })
  }
  // The fourth follow-up starts a new session, which waits out the cooldown.
  const t = T + SESSION_FOLLOW_UPS * FOLLOW_UP_GAP_MS
  assert.partialDeepStrictEqual(q.take('a', t + FOLLOW_UP_GAP_MS), { ok: false, reason: 'cooldown', notify: true })
  assert.deepEqual(q.take('a', t + COOLDOWN_MS), { ok: true, left: DAILY_LIMIT - 2, followUp: false })
})

test('follow-ups are spaced, and the session ends after fifteen minutes', () => {
  const q = fresh()
  q.take('a', T)
  assert.partialDeepStrictEqual(q.take('a', T + 1000), { ok: false, reason: 'cooldown', notify: true })
  assert.partialDeepStrictEqual(q.take('a', T + 2000), { ok: false, notify: false })
  assert.equal(q.take('b', T + 2000).ok, true)
  assert.partialDeepStrictEqual(q.take('a', T + SESSION_MS), { ok: true, followUp: false })
})

test('the daily limit counts sessions, survives a new instance, and resets at Beijing midnight', () => {
  const file = tempFile()
  let t = T
  for (let i = 0; i < DAILY_LIMIT; i++) t = session(new Quota(openStateDb(file)), 'a', t)
  assert.partialDeepStrictEqual(new Quota(openStateDb(file)).take('a', t), { ok: false, reason: 'daily', notify: true })
  assert.partialDeepStrictEqual(new Quota(openStateDb(file)).take('a', t + COOLDOWN_MS), { reason: 'daily', notify: false })
  // 00:00 Beijing next day is 16:00 UTC today.
  assert.equal(new Quota(openStateDb(file)).take('a', Date.UTC(2026, 11, 11, 16)).ok, true)
})

test('a friend gets fifty sessions', () => {
  const q = fresh()
  let t = T
  for (let i = 0; i < DAILY_LIMIT; i++) t = session(q, 'a', t, FRIEND_DAILY_LIMIT)
  assert.partialDeepStrictEqual(q.take('a', t, FRIEND_DAILY_LIMIT), { ok: true, left: FRIEND_DAILY_LIMIT - DAILY_LIMIT - 1 })
})

test('the cooldown holds across Beijing midnight', () => {
  const q = fresh()
  const midnight = Date.UTC(2026, 11, 11, 16)
  assert.equal(q.take('a', midnight - SESSION_MS - 30_000).ok, true)
  assert.equal(q.take('a', midnight - 30_000).ok, true)
  assert.equal(q.take('b', midnight + 5_000).ok, true)
  assert.equal(q.take('a', midnight + 5_000).ok, false)
})
