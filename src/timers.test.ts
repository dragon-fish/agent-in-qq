import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openStateDb } from './state.js'
import { addLoop, addOnce, checkCron, due, listTimers, QuietFilter, settle, timerReply } from './timers.js'

const at = (text: string) => new Date(text).getTime()
const NOW = at('2027-03-01T08:00:00')
const MIN = 60_000
const DAY = 86_400_000

test('a loop whose cron times ever come within 4 hours is refused, across midnight and month ends too', () => {
  for (const ok of ['0 */4 * * *', '0 */5 * * *', '0 9 * * *', '0 9 29 2 *', '0 9,13 * * 1']) checkCron(ok, NOW)
  for (const bad of ['0 */3 * * *', '0 9,12 * * *', '0 1,23 * * *', '0 1,23 1,31 * *', '0 9,10 29 2 *', '* * * * *']) {
    assert.throws(() => checkCron(bad, NOW), /at least 4 hours/, bad)
  }
  for (const bad of ['0 0 30 2 *', '@daily', '0 9 * *', '0 25 * * *', '0 0 9 * * *']) assert.throws(() => checkCron(bad, NOW), /cron:/, bad)
})

test('out of range is refused and nothing is written', () => {
  const db = openStateDb(':memory:')
  const once = (input: object) => () => addOnce('x', { note: 'n', ...input }, NOW, db)
  const loop = (input: object) => () => addLoop('x', { cron: '0 9 * * *', note: 'n', ...input }, NOW, db)
  for (const bad of [
    once({ in_minutes: 0 }), once({ in_minutes: 1.5 }), once({ in_minutes: 31 * 1440 }), once({}),
    once({ in_minutes: 5, at: '2027-03-01 09:00' }), once({ at: '2027-02-28 09:00' }), once({ at: '2027-02-30 09:00' }),
    loop({ window_minutes: 181 }), loop({ window_minutes: -1 }), loop({ until: '2027-03-01 08:30' }), loop({ note: ' ' }),
  ]) assert.throws(bad)
  assert.equal(listTimers(db).length, 0)
  for (let i = 0; i < 10; i++) addOnce(`t${i}`, { note: 'n', in_minutes: 1 }, NOW, db)
  assert.throws(() => addOnce('t10', { note: 'n', in_minutes: 1 }, NOW, db), /already 10/)
  assert.equal(listTimers(db).length, 10)
})

test('a single shot 30 days ahead waits its 30 days, then goes off once', () => {
  const db = openStateDb(':memory:')
  addOnce('a', { note: 'n', in_minutes: 30 * 1440 }, NOW, db)
  for (const early of [NOW, NOW + 25 * DAY, NOW + 30 * DAY - 1]) assert.equal(due(early, true, db), null)
  const f = due(NOW + 30 * DAY, false, db)!
  assert.equal(f.lateMs, 0)
  settle(f, NOW + 30 * DAY, db)
  assert.equal(listTimers(db).length, 0)
})

test('a loop goes off at the moment drawn in its window, waits for quiet, and draws again', () => {
  const db = openStateDb(':memory:')
  addLoop('a', { cron: '0 9 * * *', note: 'n', window_minutes: 60 }, NOW, db, () => 0.5)
  const fire = at('2027-03-01T09:30:00')
  assert.equal(due(fire - 1, true, db), null)
  assert.equal(due(fire, false, db), null)
  settle(due(fire, true, db)!, fire, db)
  const [again] = listTimers(db)
  assert.equal(again.planned, at('2027-03-02T09:00:00'))
  assert.ok(again.fire >= again.planned && again.fire <= again.planned + 60 * MIN)
})

test('runs missed are made up once, as the latest of them, and late from the moment drawn', () => {
  const db = openStateDb(':memory:')
  addLoop('a', { cron: '0 9 * * *', note: 'n', window_minutes: 60 }, NOW, db, () => 0.5)
  const sameDay = due(at('2027-03-01T12:30:00'), true, db)!
  assert.deepEqual([sameDay.planned, sameDay.missedBefore, sameDay.lateMs], [at('2027-03-01T09:00:00'), 0, 180 * MIN])
  const inWindow = due(at('2027-03-03T09:20:00'), true, db)!
  assert.deepEqual([inWindow.planned, inWindow.missedBefore, inWindow.lateMs], [at('2027-03-03T09:00:00'), 2, 0])
  const back = at('2027-03-03T12:00:00')
  assert.equal(due(back, true, db)!.lateMs, 120 * MIN)
  settle(due(back, true, db)!, back, db)
  assert.equal(due(back, true, db), null)
  assert.equal(listTimers(db)[0].planned, at('2027-03-04T09:00:00'))
})

test('no run is planned past until, and the last one ends the timer', () => {
  const db = openStateDb(':memory:')
  addLoop('a', { cron: '0 9 * * *', note: 'n', until: '2027-03-02 09:00' }, NOW, db)
  const first = at('2027-03-01T09:00:00')
  settle(due(first, true, db)!, first, db)
  // Off for days: what is made up is the last run before until, not one after it.
  const back = at('2027-03-09T12:00:00')
  const last = due(back, true, db)!
  assert.equal(last.planned, at('2027-03-02T09:00:00'))
  settle(last, back, db)
  assert.equal(listTimers(db).length, 0)
})

test('the quiet marker never gets out, however it is cut, and quiet last words silence the turn', () => {
  for (const text of ['<quiet>', '好<quiet>\n\n呀', 'a < b, <qu', '<quiet><quiet>']) {
    const f = new QuietFilter()
    const out = [...text].map(c => f.push(c)).join('') + f.flush()
    assert.equal(out, text === '好<quiet>\n\n呀' ? '好呀' : text.replaceAll('<quiet>', ''))
  }
  assert.equal(timerReply(['我看看几点', '<quiet>\n']), '')
  assert.equal(timerReply(['早 <quiet>', '安']), '早 \n\n安')
})
