/**
 * Timers a persona sets for itself, so it can speak first: loops on a cron
 * expression and single shots. They are kept in state.db, so they outlive the
 * session and the process.
 *
 * A parameter out of range throws, saying what is allowed. Do not adjust one
 * to fit: the persona would go on believing it set something else.
 *
 * Whoever drives this polls `due` and compares times. Do not arm a setTimeout
 * per timer: past 2^31-1 ms, about 24.8 days, it fires at once, and it does
 * not count the time the machine sleeps.
 */

import type { DatabaseSync } from 'node:sqlite'
import { Cron } from 'croner'
import { stateDb, transaction } from './state.js'
import { framingJson, fullTime } from './turn.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const MAX_TIMERS = 10
const MIN_LOOP_GAP = 4 * HOUR
const MAX_WINDOW_MINUTES = 180
const MIN_ONCE = MINUTE
const MAX_ONCE = 30 * DAY
const MAX_NOTE = 2000
/** Later than this is worth mentioning; less is the polling. */
const LATE = 2 * MINUTE
/** How far ahead a loop's runs are checked against each other: past a leap day. */
const GAP_HORIZON = 5 * 366 * DAY

export type Timer = {
  id: string
  /** null for a single shot. */
  cron: string | null
  until: number | null
  /** Minutes from `planned` within which each run goes off, at a moment drawn for it. */
  window: number
  note: string
  /** The time it is set for. */
  planned: number
  /** The moment drawn in the window. Kept, so a restart does not draw again. */
  fire: number
}

/** A timer whose time has come, and how it stands against the time it was set for. */
export type Firing = {
  timer: Timer
  /** The latest of its times that has passed; earlier ones it missed are not made up. */
  planned: number
  missedBefore: number
  /** 0 when it is on time. */
  lateMs: number
}

// ------------------------------------------------------------- the schedule

const next = (cron: string, after: number): number | null =>
  new Cron(cron, { mode: '5-part', paused: true }).nextRun(new Date(after))?.getTime() ?? null

/** A local "YYYY-MM-DD HH:MM". */
export function parseLocalTime(text: string, field: string): number {
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)$/.exec(text.trim())
  const [y, mo, d, h, mi] = (m ?? []).slice(1).map(Number)
  const at = m ? new Date(y, mo - 1, d, h, mi) : null
  // Date rolls 02-30 over into March rather than refuse it.
  if (!at || at.getMonth() !== mo - 1 || at.getDate() !== d || at.getHours() !== h || at.getMinutes() !== mi) {
    throw new Error(`${field}: "${text}" is not a time. Write a local time as YYYY-MM-DD HH:MM, for example 2027-03-05 09:30.`)
  }
  return at.getTime()
}

/** Throws unless `cron` has five fields, runs at all, and never twice within MIN_LOOP_GAP. */
export function checkCron(cron: string, now: number): void {
  if (cron.trim().split(/\s+/).length !== 5) {
    throw new Error(`cron: "${cron}" does not have the five fields "minute hour day-of-month month day-of-week".`)
  }
  let prev: number | null
  try {
    prev = next(cron, now)
  } catch (err) {
    throw new Error(`cron: "${cron}" cannot be read: ${err instanceof Error ? err.message : err}`)
  }
  if (prev === null) throw new Error(`cron: "${cron}" never comes round.`)
  // By the clock on the wall: a daylight-saving change does not bring two runs closer.
  const wall = (ms: number) => ms - new Date(ms).getTimezoneOffset() * MINUTE
  while (prev < now + GAP_HORIZON) {
    const at = next(cron, prev)
    if (at === null) return
    if (wall(at) - wall(prev) < MIN_LOOP_GAP) {
      throw new Error(
        `cron: "${cron}" runs at ${fullTime(prev)} and again at ${fullTime(at)}. Runs of a loop must be at least 4 hours apart. No timer was set.`,
      )
    }
    prev = at
  }
}

const draw = (planned: number, window: number, random: () => number) => planned + Math.round(random() * window * MINUTE)

/** How a timer stands at `now`, or null while its time has not come. */
export function firingAt(timer: Timer, now: number): Firing | null {
  if (timer.fire > now) return null
  let planned = timer.planned
  let missedBefore = 0
  if (timer.cron) {
    for (;;) {
      const at = next(timer.cron, planned)
      if (at === null || at > now || (timer.until !== null && at > timer.until)) break
      planned = at
      missedBefore++
    }
  }
  // Of a run after the one stored no moment was drawn; its window is all there is to be late for.
  const late = now - (missedBefore ? planned + timer.window * MINUTE : timer.fire)
  return { timer, planned, missedBefore, lateMs: late >= LATE ? late : 0 }
}

/** The run after a firing, or null when there is none and the timer is over. */
export function rescheduled(firing: Firing, now: number, random: () => number = Math.random): Timer | null {
  const { timer } = firing
  if (!timer.cron) return null
  const planned = next(timer.cron, now)
  if (planned === null || (timer.until !== null && planned > timer.until)) return null
  return { ...timer, planned, fire: draw(planned, timer.window, random) }
}

// --------------------------------------------------------------- the store

type Row = { id: string; cron: string | null; until_at: number | null; window: number; note: string; planned_at: number; fire_at: number }

const fromRow = (r: Row): Timer => ({
  id: r.id, cron: r.cron, until: r.until_at, window: r.window, note: r.note, planned: r.planned_at, fire: r.fire_at,
})

export function listTimers(db: DatabaseSync = stateDb()): Timer[] {
  return (db.prepare('SELECT * FROM timers ORDER BY planned_at').all() as Row[]).map(fromRow)
}

export function cancelTimer(id: string, db: DatabaseSync = stateDb()): void {
  if (!db.prepare('DELETE FROM timers WHERE id = ?').run(id).changes) throw new Error(`There is no timer ${id}.`)
}

function put(timer: Timer, db: DatabaseSync): void {
  db.prepare(
    'INSERT OR REPLACE INTO timers (id, cron, until_at, window, note, planned_at, fire_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(timer.id, timer.cron, timer.until, timer.window, timer.note, timer.planned, timer.fire)
}

function add(timer: Timer, db: DatabaseSync): Timer {
  if (!timer.note.trim()) throw new Error('note: it is empty. Write yourself what this timer is for.')
  if (timer.note.length > MAX_NOTE) throw new Error(`note: ${timer.note.length} characters; at most ${MAX_NOTE}.`)
  transaction(db, () => {
    const { n } = db.prepare('SELECT count(*) AS n FROM timers').get() as { n: number }
    if (n >= MAX_TIMERS) throw new Error(`There are already ${n} timers, the most there can be. Cancel one first. No timer was set.`)
    put(timer, db)
  })
  return timer
}

export function addLoop(
  id: string,
  input: { cron: string; note: string; until?: string; window_minutes?: number },
  now: number,
  db: DatabaseSync = stateDb(),
  random: () => number = Math.random,
): Timer {
  const window = input.window_minutes ?? 0
  if (!Number.isInteger(window) || window < 0 || window > MAX_WINDOW_MINUTES) {
    throw new Error(`window_minutes: ${window} is not a whole number from 0 to ${MAX_WINDOW_MINUTES}. No timer was set.`)
  }
  const cron = input.cron.trim()
  checkCron(cron, now)
  const until = input.until === undefined ? null : parseLocalTime(input.until, 'until')
  const planned = next(cron, now)!
  if (until !== null && planned > until) {
    throw new Error(`until: the first run would be ${fullTime(planned)}, after ${fullTime(until)}. No timer was set.`)
  }
  return add({ id, cron, until, window, note: input.note, planned, fire: draw(planned, window, random) }, db)
}

export function addOnce(
  id: string,
  input: { note: string; in_minutes?: number; at?: string },
  now: number,
  db: DatabaseSync = stateDb(),
): Timer {
  if ((input.in_minutes === undefined) === (input.at === undefined)) {
    throw new Error('Give either in_minutes or at, and not both. No timer was set.')
  }
  if (input.in_minutes !== undefined && !Number.isInteger(input.in_minutes)) {
    throw new Error(`in_minutes: ${input.in_minutes} is not a whole number. No timer was set.`)
  }
  const planned = input.at === undefined ? now + input.in_minutes! * MINUTE : parseLocalTime(input.at, 'at')
  if (planned - now < MIN_ONCE || planned - now > MAX_ONCE) {
    throw new Error(
      `${fullTime(planned)} is out of range: it is ${fullTime(now)} now, and a single timer goes off from 1 minute to 30 days ahead. ` +
        'For a day further off, a loop can come round once a year. No timer was set.',
    )
  }
  return add({ id, cron: null, until: null, window: 0, note: input.note, planned, fire: planned }, db)
}

/**
 * The timer to go off now, single shots first, or null. A loop waits while
 * `quiet` is false.
 */
export function due(now: number, quiet: boolean, db: DatabaseSync = stateDb()): Firing | null {
  const firings = listTimers(db).map(t => firingAt(t, now)).filter(f => f !== null)
  return firings.find(f => !f.timer.cron) ?? (quiet ? (firings[0] ?? null) : null)
}

/** Record that `firing` was handed over: its next run, or that it is over. */
export function settle(firing: Firing, now: number, db: DatabaseSync = stateDb()): void {
  const after = rescheduled(firing, now)
  if (after) put(after, db)
  else cancelTimer(firing.timer.id, db)
}

// ------------------------------------------------------------- what it reads

export function describeTimer(t: Timer): string {
  return framingJson({
    id: t.id,
    ...(t.cron
      ? { cron: t.cron, next: fullTime(t.planned), window_minutes: t.window, until: t.until === null ? 'none' : fullTime(t.until) }
      : { once_at: fullTime(t.planned) }),
    note: t.note,
  })
}

/** What wakes the persona. Kept apart from `<user_message>`: nobody spoke. */
export function wrapFiring(f: Firing, now: number): string {
  const minutes = Math.round(f.lateMs / MINUTE)
  return `<timer>\n${framingJson({
    id: f.timer.id,
    planned: fullTime(f.planned),
    window_minutes: f.timer.window || undefined,
    now: fullTime(now),
    late: f.lateMs ? (minutes < 60 ? `${minutes} minutes` : `${(minutes / 60).toFixed(1)} hours`) : undefined,
    missed_before_this: f.missedBefore || undefined,
    note: f.timer.note,
  })}\n</timer>`
}

// ------------------------------------------------------------------ silence

/** What the persona writes instead of a reply to leave the owner alone. Never reaches QQ. */
export const QUIET = '<quiet>'

/** Takes QUIET out of streamed text, holding back a tail that could be its start. */
export class QuietFilter {
  private held = ''
  /** Just removed one: the blank left behind it is not worth a message. */
  private trim = false

  push(text: string): string {
    let out = ''
    let buf = this.held + text
    this.held = ''
    for (let at = buf.indexOf(QUIET); at >= 0; at = buf.indexOf(QUIET)) {
      out += this.trimmed(buf.slice(0, at))
      this.trim = true
      buf = buf.slice(at + QUIET.length)
    }
    for (let n = Math.min(buf.length, QUIET.length - 1); n > 0; n--) {
      if (!QUIET.startsWith(buf.slice(-n))) continue
      this.held = buf.slice(-n)
      buf = buf.slice(0, -n)
      break
    }
    return out + this.trimmed(buf)
  }

  /** The text is over: what was held back was only ever text. */
  flush(): string {
    const rest = this.trimmed(this.held)
    this.held = ''
    this.trim = false
    return rest
  }

  private trimmed(text: string): string {
    if (!this.trim) return text
    const rest = text.trimStart()
    if (rest) this.trim = false
    return rest
  }
}

export const stripQuiet = (text: string): string => text.replaceAll(QUIET, '')

/** What to send of a turn a timer started: nothing when its last words are only QUIET. */
export function timerReply(said: string[]): string {
  if (said.at(-1)?.trim() === QUIET) return ''
  return stripQuiet(said.join('\n\n')).trim()
}
