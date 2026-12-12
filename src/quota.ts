/**
 * How often someone who is not an op may wake the bot in an open group, per
 * member_openid, shared by every open group. What is counted is a session: a
 * wake, plus up to three follow-ups within fifteen minutes of it, costs one.
 * A new session waits a minute after the last wake; a follow-up ten seconds.
 * Ten sessions a day, or fifty for someone the owner marked a friend.
 *
 * Kept on disk: counts held in memory would let anyone reset their day by
 * waiting for the bridge to restart, which it does often.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

export const COOLDOWN_MS = 60_000
export const DAILY_LIMIT = 10
export const FRIEND_DAILY_LIMIT = 50
export const SESSION_MS = 15 * 60_000
export const SESSION_FOLLOW_UPS = 3
export const FOLLOW_UP_GAP_MS = 10_000

type Entry = {
  /** When the last accepted turn started. */
  last: number
  /** The Beijing calendar day `count` belongs to. */
  day: string
  count: number
  /** The session under way: when it began, and how many follow-ups it has had. */
  session?: { start: number; followUps: number }
  /** `last` of the cooldown window a refusal was already sent for. */
  warnedWindow?: number
  /** The day a daily-limit refusal was already sent on. */
  warnedDay?: string
}

export type Verdict =
  /** `left` is sessions left today; `followUp` when this wake rode on the session under way. */
  | { ok: true; left: number; followUp: boolean }
  /** `notify` is true once per window or day: later refusals go unanswered. */
  | { ok: false; reason: 'cooldown'; waitMs: number; notify: boolean }
  | { ok: false; reason: 'daily'; notify: boolean }

/** The calendar day in Beijing, which is where the day resets. */
export function beijingDay(ms: number): string {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10)
}

export class Quota {
  constructor(
    private readonly file: string,
    private readonly log: (...args: unknown[]) => void = () => {},
  ) {}

  private load(): Record<string, Entry> {
    if (!existsSync(this.file)) return {}
    try {
      return JSON.parse(readFileSync(this.file, 'utf8'))
    } catch (err) {
      // Written by rename, so this is damage from outside; starting over is
      // all that is left, but not silently.
      this.log('quota.json unreadable, counts start over:', err)
      return {}
    }
  }

  private save(all: Record<string, Entry>, today: string, now: number): void {
    // Yesterday's entries count for nothing once their cooldown is over.
    for (const [id, e] of Object.entries(all)) if (e.day !== today && now - e.last >= COOLDOWN_MS) delete all[id]
    // Whole or not at all: a torn file would hand everyone a fresh day.
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 })
    renameSync(tmp, this.file)
  }

  /** Spend a wake for `openid` if allowed, against `limit` sessions a day. A refusal is not counted. */
  take(openid: string, now = Date.now(), limit = DAILY_LIMIT): Verdict {
    const all = this.load()
    const today = beijingDay(now)
    const prev = all[openid]
    const e: Entry = prev && prev.day === today ? prev : { last: prev?.last ?? 0, day: today, count: 0 }
    const s = e.session
    const inSession = s !== undefined && now - s.start < SESSION_MS && s.followUps < SESSION_FOLLOW_UPS
    let verdict: Verdict
    if (inSession && now - e.last >= FOLLOW_UP_GAP_MS) {
      s.followUps++
      e.last = now
      verdict = { ok: true, left: Math.max(0, limit - e.count), followUp: true }
    } else if (inSession) {
      verdict = { ok: false, reason: 'cooldown', waitMs: FOLLOW_UP_GAP_MS - (now - e.last), notify: e.warnedWindow !== e.last }
      e.warnedWindow = e.last
    } else if (e.count >= limit) {
      verdict = { ok: false, reason: 'daily', notify: e.warnedDay !== today }
      e.warnedDay = today
    } else if (now - e.last < COOLDOWN_MS) {
      verdict = { ok: false, reason: 'cooldown', waitMs: COOLDOWN_MS - (now - e.last), notify: e.warnedWindow !== e.last }
      e.warnedWindow = e.last
    } else {
      e.last = now
      e.count++
      e.session = { start: now, followUps: 0 }
      verdict = { ok: true, left: limit - e.count, followUp: false }
    }
    all[openid] = e
    this.save(all, today, now)
    return verdict
  }
}
