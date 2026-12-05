import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readStreamSettings, rotationDue } from './stream-policy.js'

test('time and final switches can be disabled independently', () => {
  const timedOff = readStreamSettings({ QQ_STREAM_ROTATE_AFTER_SECONDS: '0' })
  assert.equal(timedOff.rotateAfterMs, 0)
  assert.equal(timedOff.separateFinal, true)
  const finalOff = readStreamSettings({ QQ_STREAM_SEPARATE_FINAL: 'false' })
  assert.equal(finalOff.separateFinal, false)
  assert.equal(finalOff.rotateAfterMs, 120000)
})

test('custom thresholds convert seconds and accept an uncapped passive allowance', () => {
  const config = readStreamSettings({ QQ_STREAM_ROTATE_AFTER_SECONDS: '37', QQ_C2C_PASSIVE_MAX_USES: '0' })
  assert.equal(config.rotateAfterMs, 37000)
  assert.equal(config.c2cPassiveMaxUses, 0)
})

test('bad configuration fails instead of silently disabling the policy', () => {
  for (const value of ['-1', '1.5', '', 'Infinity', 'oops', String(Number.MAX_SAFE_INTEGER)]) {
    assert.throws(() => readStreamSettings({ QQ_STREAM_ROTATE_AFTER_SECONDS: value }), /QQ_STREAM_ROTATE_AFTER_SECONDS/)
  }
  for (const value of ['yes', '0', 'FALSE', '']) {
    assert.throws(() => readStreamSettings({ QQ_STREAM_SEPARATE_FINAL: value }), /QQ_STREAM_SEPARATE_FINAL/)
  }
  assert.throws(() => readStreamSettings({ QQ_C2C_PASSIVE_MAX_USES: '-1' }), /QQ_C2C_PASSIVE_MAX_USES/)
})

test('rotation waits for a real opened stream and the full configured interval', () => {
  assert.equal(rotationDue(null, 120000, 999999), false)
  assert.equal(rotationDue(0, 120000, 119999), false)
  assert.equal(rotationDue(0, 120000, 120000), true)
  assert.equal(rotationDue(120000, 120000, 120001), false)
  assert.equal(rotationDue(0, 0, 999999), false)
})
