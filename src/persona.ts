/**
 * Persona mode (QQ_PERSONA=1): the whole bot is one character, in the owner's
 * private chat only.
 *
 * The character is `soul.md` in its home, `<state dir>/home/`: its working
 * directory, the only place its file tools and MEDIA lines reach, and where
 * its memory is kept. The soul is the character's own to write. What it may
 * use is not: keep tools and skills in the bot's `.env`, or it could grant
 * itself more.
 *
 * It sees only the skills named there, found by directory name in
 * `~/.claude/skills/`. They are read-only to it: Claude Code runs the shell
 * commands a skill carries, so a character that could write one could run
 * anything. The skills it writes itself, in `skills/` in its home, are never
 * given to Claude Code for that reason: the prompt lists them and it reads them
 * as plain files.
 *
 * MCP servers come from `<state dir>/mcp.json`, outside the home for the same
 * reason as `.env`.
 *
 * Its messages carry the time. Late at night that makes it bring up sleep, and
 * telling it not to changes nothing. What stops it is the soul saying what being
 * up late, or being asked about it, means to the owner; a bare "night owl" does
 * not. That is the owner's to write, not the code's.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'

export type Persona = { soul: string; tools: string[]; skills: string[] }

/** `servers` as the SDK takes them; `free` names the tools, or whole servers, called without asking the owner. */
export type PersonaMcp = { servers: Record<string, Record<string, unknown>>; free: Set<string> }

/** What a character starts from: finding out who it is comes first. Adapted from OpenClaw's SOUL.md and BOOTSTRAP.md. */
const BLANK_SOUL = readFileSync(new URL('./soul-template.md', import.meta.url), 'utf8').trim()

/** The one tool of the bridge's own set a persona gets; the rest manage groups and the bridge itself. */
export const PERSONA_QQ_TOOL = 'qq_ask'

/** Its timers; see timers.ts. */
const PERSONA_TIMERS = ['timer_loop', 'timer_once', 'timer_list', 'timer_cancel']

const OWN_TOOLS = [PERSONA_QQ_TOOL, ...PERSONA_TIMERS].map(name => `mcp__qq__${name}`)

export const DEFAULT_TOOLS = ['WebSearch', 'WebFetch', 'Read', 'Write', 'Edit', 'Glob', 'Grep', ...OWN_TOOLS]

const SKILL_RE = /^[\p{L}\p{N}_-]+$/u

/** The soul as it stands. One missing or empty starts over blank. */
function readSoul(home: string): string {
  const path = join(home, 'soul.md')
  const soul = existsSync(path) ? readFileSync(path, 'utf8').trim() : ''
  if (soul) return soul
  writeFileSync(path, `${BLANK_SOUL}\n`)
  return BLANK_SOUL
}

/** What the bot's `.env` lets the character use. */
export function personaGrants(env: Record<string, string | undefined>): Pick<Persona, 'tools' | 'skills'> {
  const list = (v = '') => v.split(',').map(t => t.trim()).filter(Boolean)
  const skills = list(env.QQ_PERSONA_SKILLS)
  for (const skill of skills) if (!SKILL_RE.test(skill)) throw new Error(`QQ_PERSONA_SKILLS: bad skill name ${skill}`)
  const tools = [...DEFAULT_TOOLS, ...list(env.QQ_PERSONA_EXTRA_TOOLS), ...(skills.length ? ['Skill'] : [])]
  return { tools: [...new Set(tools)], skills }
}

export function loadPersona(home: string): Persona {
  return { soul: readSoul(home), ...personaGrants(process.env) }
}

const SERVER_RE = /^[a-z0-9-]+$/

/**
 * The servers in `mcp.json`, in the format of Claude Code's `.mcp.json` plus
 * `autoAllow` on each: true for all of its tools, or a list of tool names.
 */
export function loadMcp(stateDir: string): PersonaMcp {
  const path = join(stateDir, 'mcp.json')
  const mcp: PersonaMcp = { servers: {}, free: new Set() }
  if (!existsSync(path)) return mcp
  for (const [name, entry] of Object.entries<Record<string, unknown>>(JSON.parse(readFileSync(path, 'utf8')).mcpServers)) {
    if (!SERVER_RE.test(name) || name === 'qq') throw new Error(`mcp.json: bad server name ${name}`)
    const { autoAllow = [], ...server } = entry
    if (autoAllow !== true && !(Array.isArray(autoAllow) && autoAllow.every(t => typeof t === 'string'))) {
      throw new Error(`mcp.json: autoAllow of ${name} must be true or a list of tool names`)
    }
    mcp.servers[name] = server
    if (autoAllow === true) mcp.free.add(`mcp__${name}`)
    else for (const tool of autoAllow) mcp.free.add(`mcp__${name}__${tool}`)
  }
  return mcp
}

/** What the prompt says of the skills the character wrote: one line each, or nothing. */
export function ownSkills(home: string): string {
  const dir = join(home, 'skills')
  if (!existsSync(dir)) return ''
  const lines = readdirSync(dir).sort().flatMap(name => {
    const path = join(dir, name, 'SKILL.md')
    if (!existsSync(path) || !insideHome(home, path)) return []
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(path, 'utf8'))?.[1] ?? ''
    const description = /^description:\s*(.+)$/m.exec(front)?.[1]?.trim() ?? '(no description)'
    return [`- \`skills/${name}/SKILL.md\`: ${description}`]
  })
  return lines.length ? `The skills you have:\n\n${lines.join('\n')}` : ''
}

/** Where a skill the persona names really is, symlinks followed. */
function skillDir(name: string): string {
  const dir = join(homedir(), '.claude', 'skills', name)
  if (!existsSync(join(dir, 'SKILL.md'))) throw new Error(`找不到 skill ${name}`)
  return realpathSync(dir)
}

const KIT = 'kit'

/**
 * A plugin holding links to just the persona's skills, rebuilt each time:
 * loading them any other way brings in every skill on the machine. It sits
 * outside the home, since a plugin the persona could write to could add hooks.
 */
export function buildKit(stateDir: string, persona: Persona): { path: string; skills: string[]; dirs: string[] } | null {
  if (!persona.skills.length) return null
  const path = join(stateDir, '.persona-kit')
  rmSync(path, { recursive: true, force: true })
  mkdirSync(join(path, '.claude-plugin'), { recursive: true })
  mkdirSync(join(path, 'skills'))
  writeFileSync(join(path, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: KIT, version: '0.0.1' }))
  const dirs = persona.skills.map(name => {
    const target = skillDir(name)
    symlinkSync(target, join(path, 'skills', name), 'junction')
    return target
  })
  return { path, skills: persona.skills.map(name => `${KIT}:${name}`), dirs }
}

/** The persona's home, created if missing, with symlinks resolved: `insideHome` compares real paths. */
export function personaHome(stateDir: string): string {
  const home = join(stateDir, 'home')
  mkdirSync(home, { recursive: true })
  return realpathSync(home)
}

/** `path` with symlinks resolved as far as it exists; the rest is appended as written. */
function realish(path: string): string {
  if (existsSync(path)) return realpathSync(path)
  const parent = dirname(path)
  return parent === path ? path : join(realish(parent), basename(path))
}

/** Whether `path`, relative ones taken from `home`, is in `home` once symlinks are followed. */
export function insideHome(home: string, path: string): boolean {
  const real = realish(resolve(home, path))
  return real === home || real.startsWith(home + sep)
}

const FILE_TOOLS: Record<string, string> = { Read: 'file_path', Write: 'file_path', Edit: 'file_path', Glob: 'path', Grep: 'path' }

const READ_ONLY = new Set(['Read', 'Glob', 'Grep'])

/**
 * What the persona's tool call gets without anyone being asked; 'ask' goes to the
 * owner as a card. `readable` are directories outside the home it may read: its
 * skills. `free` is `PersonaMcp.free`.
 */
export function personaToolVerdict(
  home: string,
  tool: string,
  input: Record<string, unknown>,
  readable: string[] = [],
  free: ReadonlySet<string> = new Set(),
): 'allow' | 'deny' | 'ask' {
  if (tool === 'Skill' || tool === 'WebSearch' || tool === 'WebFetch' || OWN_TOOLS.includes(tool)) return 'allow'
  if (free.has(tool) || free.has(tool.split('__').slice(0, 2).join('__'))) return 'allow'
  const field = FILE_TOOLS[tool]
  if (!field) return 'ask'
  const path = typeof input[field] === 'string' ? (input[field] as string) : '.'
  // Claude Code expands a leading ~ after this check, so it is not the file name it looks like here.
  if (path.trim().startsWith('~')) return 'deny'
  // A glob can climb out of the directory it starts in.
  const pattern = tool === 'Glob' && typeof input.pattern === 'string' ? input.pattern : ''
  if (/^[/~]/.test(pattern) || pattern.split(/[\\/{},]/).includes('..')) return 'deny'
  if (insideHome(home, path)) return 'allow'
  return READ_ONLY.has(tool) && isAbsolute(path) && readable.some(dir => insideHome(dir, path)) ? 'allow' : 'deny'
}
