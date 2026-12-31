import { test } from 'node:test'
import assert from 'node:assert/strict'
import { digest, missing, type Given } from './given.js'

const of = (session: string | null, context: string, profile = ''): Given => ({ session, context: digest(context), profile: digest(profile) })

test('a resumed session is told only what changed while it was closed', () => {
  assert.deepEqual(missing('a', of('a', 'v1', 'p'), of(null, 'v1', 'p'), of('a', 'v1', 'p')), { context: false, profile: false })
  assert.deepEqual(missing('a', of('a', 'v1', 'p'), of(null, 'v2', 'q'), of('a', 'v2', 'q')), { context: true, profile: true })
  assert.deepEqual(missing('a', of('a', 'v1', 'p'), of(null, 'v1'), of('a', 'v1')), { context: false, profile: true })
})

test('a record of another session says nothing about this one', () => {
  assert.deepEqual(missing('b', of('a', 'v1', 'p'), of(null, 'v1', 'p'), of('b', 'v1', 'p')), { context: true, profile: true })
  assert.deepEqual(missing('b', null, of(null, 'v1'), of('b', 'v1')), { context: true, profile: false })
})

test('a session about to begin has the prompt it will be opened with', () => {
  assert.deepEqual(missing(null, of('a', 'v0', 'old'), of(null, 'v1', 'p'), of(null, 'v1', 'p')), { context: false, profile: false })
  assert.deepEqual(missing(null, null, of(null, 'v1'), of(null, 'v2')), { context: true, profile: false })
})
