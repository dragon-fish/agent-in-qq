/**
 * How often someone who is not an op may wake the bot in an open group: one
 * turn a minute, ten a day, per member_openid, shared by every open group.
 *
 * Kept on disk: counts held in memory would let anyone reset their day by
 * waiting for the bridge to restart, which it does often.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

export const COOLDOWN_MS = 60_000
export const DAILY_LIMIT = 10

type Entry = {
  /** When the last accepted turn started. */
  last: number
  /** The Beijing calendar day `count` belongs to. */
  day: string
  count: number
  /** `last` of the cooldown window a refusal was already sent for. */
  warnedWindow?: number
  /** The day a daily-limit refusal was already sent on. */
  warnedDay?: string
}

export type Verdict =
  | { ok: true; left: number }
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

  /** Spend one turn for `openid` if allowed. A refusal is not counted. */
  take(openid: string, now = Date.now()): Verdict {
    const all = this.load()
    const today = beijingDay(now)
    const prev = all[openid]
    const e: Entry = prev && prev.day === today ? prev : { last: prev?.last ?? 0, day: today, count: 0 }
    let verdict: Verdict
    if (e.count >= DAILY_LIMIT) {
      verdict = { ok: false, reason: 'daily', notify: e.warnedDay !== today }
      e.warnedDay = today
    } else if (now - e.last < COOLDOWN_MS) {
      verdict = { ok: false, reason: 'cooldown', waitMs: COOLDOWN_MS - (now - e.last), notify: e.warnedWindow !== e.last }
      e.warnedWindow = e.last
    } else {
      e.last = now
      e.count++
      verdict = { ok: true, left: DAILY_LIMIT - e.count }
    }
    all[openid] = e
    this.save(all, today, now)
    return verdict
  }
}
