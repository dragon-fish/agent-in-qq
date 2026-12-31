/**
 * The private chat's profile: how the owner wants to be talked with there, in
 * a file of their own words. It goes into the system prompt of the private
 * session alone. Claude Code's memory cannot hold it: that belongs to the
 * working directory, so terminal sessions opened there would take the same
 * voice.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { STATE_DIR } from './state.js'

const PROFILE_FILE = join(STATE_DIR, 'profile.md')

/** The profile as it stands on disk; empty when there is none. */
export function readProfile(): string {
  try {
    return readFileSync(PROFILE_FILE, 'utf8').trim()
  } catch (err: any) {
    if (err?.code === 'ENOENT') return ''
    throw err
  }
}

/** What the private session is told: what a profile is, and the one there is. */
export function profileSection(profile: string): string {
  return [
    `The owner's profile for this private chat is \`${PROFILE_FILE}\`: the voice, manner and taste they want`,
    'from you here, a role to play included. It shapes what you say to them in this chat and nothing else.',
    'Code, files, commits, issues, what you post or send elsewhere and briefs for other agents stay as they',
    'would be without it, and so do your care, your honesty and every rule you work under.',
    'When they want it changed, edit that file: it takes effect with their next message, with no restart.',
    "Keep it out of Claude Code's own memory, which their terminal sessions share.",
    '',
    profile ? `<profile>\n${profile}\n</profile>` : 'There is no profile yet.',
  ].join('\n')
}
