/**
 * Persona mode (QQ_PERSONA=1): the whole bot is one character, in the owner's
 * private chat only.
 *
 * The character is `<state dir>/persona.md`, in the format of a Claude Code
 * agent file. Its home is `<state dir>/home/`: its working directory, the only
 * place its file tools and MEDIA lines reach, and where its memory is kept.
 * Keep persona.md out of the home, or the character could rewrite itself.
 *
 * It sees only the skills its file names, found by directory name in
 * `~/.claude/skills/`. They are read-only to it: a skill can carry shell
 * commands, so a character that could write one could run anything.
 */

import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { parse } from 'yaml'

export type Persona = {
  name: string
  description: string
  tools: string[]
  skills: string[]
  model: string | null
  prompt: string
}

/** The one bridge tool a persona gets; the rest manage groups and the bridge itself. */
export const PERSONA_QQ_TOOL = 'qq_ask'

export const DEFAULT_TOOLS = ['WebSearch', 'WebFetch', 'Read', 'Write', 'Edit', 'Glob', 'Grep', `mcp__qq__${PERSONA_QQ_TOOL}`]

const SKILL_RE = /^[\p{L}\p{N}_-]+$/u

export function parsePersona(source: string): Persona {
  const m = /^---\r?\n(?:([\s\S]*?)\r?\n)?---(?:\r?\n|$)([\s\S]*)$/.exec(source.replace(/^\uFEFF/, ''))
  if (!m) throw new Error('缺少开头的 frontmatter')
  const meta = (parse(m[1] ?? '') ?? {}) as Record<string, unknown>
  const prompt = m[2].trim()
  if (!prompt) throw new Error('正文是空的，没有人设')
  const text = (v: unknown) => (v === undefined || v === null ? '' : String(v).trim())
  const list = (v: unknown) => (Array.isArray(v) ? v.map(text) : text(v).split(',').map(t => t.trim())).filter(Boolean)
  const skills = list(meta.skills)
  for (const skill of skills) if (!SKILL_RE.test(skill)) throw new Error(`skill 名 ${skill} 只能用文字、数字、- 和 _`)
  const tools = [
    ...('tools' in meta ? list(meta.tools) : DEFAULT_TOOLS),
    ...list(meta['extra-tools']),
    ...(skills.length ? ['Skill'] : []),
  ]
  const model = text(meta.model)
  return {
    name: text(meta.name) || 'persona',
    description: text(meta.description).split('\n')[0],
    tools: [...new Set(tools)],
    skills,
    model: model && model !== 'inherit' ? model : null,
    prompt,
  }
}

/** The persona as its file stands. Throws, saying why, when the file or a skill it names cannot be used. */
export function loadPersona(stateDir: string): Persona {
  const path = join(stateDir, 'persona.md')
  if (!existsSync(path)) throw new Error(`找不到 ${path}`)
  const persona = parsePersona(readFileSync(path, 'utf8'))
  persona.skills.forEach(skillDir)
  return persona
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
 * owner as a card. `readable` are directories outside the home it may read: its skills.
 */
export function personaToolVerdict(
  home: string,
  tool: string,
  input: Record<string, unknown>,
  readable: string[] = [],
): 'allow' | 'deny' | 'ask' {
  if (tool === 'Skill' || tool === 'WebSearch' || tool === 'WebFetch' || tool === `mcp__qq__${PERSONA_QQ_TOOL}`) return 'allow'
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
