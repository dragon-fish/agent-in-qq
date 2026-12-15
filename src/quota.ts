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
import type { DatabaseSync } from 'node:sqlite'
import { type QuotaEntry as Entry, readQuota, writeQuota } from './state.js'

export const COOLDOWN_MS = 60_000
export const DAILY_LIMIT = 10
export const FRIEND_DAILY_LIMIT = 50
export const SESSION_MS = 15 * 60_000
export const SESSION_FOLLOW_UPS = 3
export const FOLLOW_UP_GAP_MS = 10_000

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
  constructor(private readonly db: DatabaseSync) {}

  private save(all: Record<string, Entry>, today: string, now: number): void {
    // Yesterday's entries count for nothing once their cooldown is over.
    for (const [id, e] of Object.entries(all)) if (e.day !== today && now - e.last >= COOLDOWN_MS) delete all[id]
    writeQuota(all, this.db)
  }

  /** Spend a wake for `openid` if allowed, against `limit` sessions a day. A refusal is not counted. */
  take(openid: string, now = Date.now(), limit = DAILY_LIMIT): Verdict {
    const all = readQuota(this.db)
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
