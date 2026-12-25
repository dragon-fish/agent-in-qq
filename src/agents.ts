/**
 * Private-chat agents: personas the owner can switch the private chat to with
 * /agent.
 *
 * Each is a markdown file with frontmatter, `<state dir>/agents/<id>.md`, in
 * the format of a Claude Code agent file. Do not move them to
 * `~/.claude/agents/`: every Claude session on the machine, a group's
 * included, could then dispatch one as a subagent, memory and all.
 *
 * The directory `<state dir>/agents/<id>/` is that agent's home: its working
 * directory, the only place its file tools and MEDIA lines reach, and where
 * its memory is kept.
 *
 * It sees only the skills its file names, found by directory name in
 * `<state dir>/agents/skills/` and then `~/.claude/skills/`. They are read-only
 * to it: a skill can carry shell commands, so an agent that could write one
 * could run anything.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { parse } from 'yaml'

export type PrivateAgent = {
  /** The file name without `.md`; keys the conversation. */
  id: string
  name: string
  description: string
  tools: string[]
  skills: string[]
  model: string | null
  prompt: string
}

/** The one bridge tool an agent gets; the rest manage groups and the bridge itself. */
export const AGENT_QQ_TOOL = 'qq_ask'

export const DEFAULT_TOOLS = ['WebSearch', 'WebFetch', 'Read', 'Write', 'Edit', 'Glob', 'Grep', `mcp__qq__${AGENT_QQ_TOOL}`]

/** `/agent default` is the backend itself, and `skills/` holds skills rather than an agent's home. */
const RESERVED = new Set(['default', 'skills'])

const ID_RE = /^[\p{L}\p{N}_-]+$/u

export function parseAgent(id: string, source: string): PrivateAgent {
  if (RESERVED.has(id.toLowerCase())) throw new Error(`${id} 是保留名，换一个文件名`)
  if (!ID_RE.test(id)) throw new Error(`文件名 ${id} 只能用文字、数字、- 和 _`)
  const m = /^---\r?\n(?:([\s\S]*?)\r?\n)?---(?:\r?\n|$)([\s\S]*)$/.exec(source.replace(/^\uFEFF/, ''))
  if (!m) throw new Error('缺少开头的 frontmatter')
  const meta = (parse(m[1] ?? '') ?? {}) as Record<string, unknown>
  const prompt = m[2].trim()
  if (!prompt) throw new Error('正文是空的，没有人设')
  const text = (v: unknown) => (v === undefined || v === null ? '' : String(v).trim())
  const list = (v: unknown) => (Array.isArray(v) ? v.map(text) : text(v).split(',').map(t => t.trim())).filter(Boolean)
  const skills = list(meta.skills)
  for (const skill of skills) if (!ID_RE.test(skill)) throw new Error(`skill 名 ${skill} 只能用文字、数字、- 和 _`)
  const tools = [
    ...('tools' in meta ? list(meta.tools) : DEFAULT_TOOLS),
    ...list(meta['extra-tools']),
    ...(skills.length ? ['Skill'] : []),
  ]
  const model = text(meta.model)
  return {
    id,
    name: text(meta.name) || id,
    description: text(meta.description).split('\n')[0],
    tools: [...new Set(tools)],
    skills,
    model: model && model !== 'inherit' ? model : null,
    prompt,
  }
}

export function loadAgent(dir: string, id: string): PrivateAgent {
  const path = join(dir, `${id}.md`)
  if (!existsSync(path)) throw new Error(`找不到 ${path}`)
  const agent = parseAgent(id, readFileSync(path, 'utf8'))
  for (const skill of agent.skills) skillDir(dir, skill)
  return agent
}

/** Where a skill named in an agent file really is, symlinks followed. */
function skillDir(dir: string, name: string): string {
  const found = [join(dir, 'skills', name), join(homedir(), '.claude', 'skills', name)]
    .find(d => existsSync(join(d, 'SKILL.md')))
  if (!found) throw new Error(`找不到 skill ${name}`)
  return realpathSync(found)
}

const KIT = 'kit'

/**
 * A plugin holding links to just `agent`'s skills, rebuilt each time: loading
 * them any other way brings in every skill on the machine. It sits outside the
 * agent's home, since a plugin the agent could write to could add hooks.
 */
export function buildKit(dir: string, agent: PrivateAgent): { path: string; skills: string[]; dirs: string[] } | null {
  if (!agent.skills.length) return null
  const path = join(dir, '.kits', agent.id)
  rmSync(path, { recursive: true, force: true })
  mkdirSync(join(path, '.claude-plugin'), { recursive: true })
  mkdirSync(join(path, 'skills'))
  writeFileSync(join(path, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: KIT, version: '0.0.1' }))
  const dirs = agent.skills.map(name => {
    const target = skillDir(dir, name)
    symlinkSync(target, join(path, 'skills', name), 'junction')
    return target
  })
  return { path, skills: agent.skills.map(name => `${KIT}:${name}`), dirs }
}

/** Every agent in `dir`, and why any file there could not be used. */
export function listAgents(dir: string): { agents: PrivateAgent[]; broken: { id: string; error: string }[] } {
  const agents: PrivateAgent[] = []
  const broken: { id: string; error: string }[] = []
  if (!existsSync(dir)) return { agents, broken }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() || entry.name.startsWith('.') || !entry.name.endsWith('.md')) continue
    const id = entry.name.slice(0, -3)
    try {
      agents.push(loadAgent(dir, id))
    } catch (err) {
      broken.push({ id, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return { agents, broken }
}

/** The agent's home, created if missing, with symlinks resolved: `insideHome` compares real paths. */
export function agentHome(dir: string, id: string): string {
  const home = join(dir, id)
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
 * What an agent's tool call gets without anyone being asked; 'ask' goes to the
 * owner as a card. `readable` are directories outside the home it may read: its skills.
 */
export function agentToolVerdict(
  home: string,
  tool: string,
  input: Record<string, unknown>,
  readable: string[] = [],
): 'allow' | 'deny' | 'ask' {
  if (tool === 'Skill' || tool === 'WebSearch' || tool === 'WebFetch' || tool === `mcp__qq__${AGENT_QQ_TOOL}`) return 'allow'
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

/** The last thing the owner said in a transcript, and the reply to it. */
export type Exchange = { user: string; reply: string | null; at: number | null }

type TranscriptMessage = { type: string; message: unknown; parent_tool_use_id?: string | null; timestamp?: string }

const messageText = (m: TranscriptMessage): string => {
  const content = (m.message as { content?: unknown } | null)?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.filter(b => b?.type === 'text').map(b => b.text).join('\n')
}

/**
 * The last exchange in a transcript. Only text the bridge wrapped as the
 * owner's counts, and only a reply to it: other user text — another agent's
 * message, a finished background task — starts turns whose replies the owner
 * may never have been shown.
 */
export function lastExchange(messages: TranscriptMessage[]): Exchange | null {
  let reply: string | null = null
  for (const m of [...messages].reverse()) {
    if (m.parent_tool_use_id) continue
    const text = messageText(m).trim()
    if (m.type === 'assistant') {
      if (text && reply === null) reply = text
      continue
    }
    if (m.type !== 'user') continue
    // The last tag pair: a harness reminder ahead of it may quote earlier text.
    const from = text.lastIndexOf('<user_message>')
    const to = text.lastIndexOf('</user_message>')
    if (from < 0 || to < from) {
      if (text) reply = null
      continue
    }
    const at = m.timestamp ? Date.parse(m.timestamp) : NaN
    return { user: text.slice(from + '<user_message>'.length, to).trim(), reply, at: Number.isNaN(at) ? null : at }
  }
  return null
}
