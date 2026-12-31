/**
 * Which instructions a conversation's session has been given: digests of the
 * operator context and of the profile, by the session they were given to.
 *
 * Claude Code records the system prompt a session begins with and resumes it
 * under that one, whatever it is handed since, until the session is compacted.
 * So an edit made before a restart is not in the prompt after it. Kept on
 * disk, this says what a resumed session still has to be told, and that one
 * with nothing to catch up on is told nothing.
 *
 * Digests and not mtimes: a checkout touches files it does not change.
 */
import { createHash } from 'node:crypto'
import { readMeta, writeMeta } from './state.js'

export type Given = {
  /** null for a session that has not reported its id yet. */
  session: string | null
  context: string
  profile: string
}

export const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)

const metaKey = (conversation: string) => `given:${conversation}`

export function loadGiven(conversation: string): Given | null {
  const saved = readMeta(metaKey(conversation))
  return saved ? (JSON.parse(saved) as Given) : null
}

export function saveGiven(conversation: string, given: Given): void {
  writeMeta(metaKey(conversation), JSON.stringify(given))
}

/**
 * What of `now` the session has not been given. `given` is what is known of
 * the last session, `prompt` what one opened now starts with. A session no
 * record speaks of is told everything; of an empty profile, nothing.
 */
export function missing(session: string | null, given: Given | null, prompt: Given, now: Given): { context: boolean; profile: boolean } {
  const has = given?.session === session ? given : session === null ? prompt : null
  return {
    context: has?.context !== now.context,
    profile: has ? has.profile !== now.profile : now.profile !== digest(''),
  }
}
