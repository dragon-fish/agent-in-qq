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
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { parse } from 'yaml'

export type PrivateAgent = {
  /** The file name without `.md`; keys the conversation. */
  id: string
  name: string
  description: string
  tools: string[]
  model: string | null
  prompt: string
}

/** The one bridge tool an agent gets; the rest manage groups and the bridge itself. */
export const AGENT_QQ_TOOL = 'qq_ask'

export const DEFAULT_TOOLS = ['WebSearch', 'WebFetch', 'Read', 'Write', 'Edit', 'Glob', `mcp__qq__${AGENT_QQ_TOOL}`]

const ID_RE = /^[\p{L}\p{N}_-]+$/u

export function parseAgent(id: string, source: string): PrivateAgent {
  if (!ID_RE.test(id)) throw new Error(`文件名 ${id} 只能用文字、数字、- 和 _`)
  const m = /^---\r?\n(?:([\s\S]*?)\r?\n)?---(?:\r?\n|$)([\s\S]*)$/.exec(source.replace(/^\uFEFF/, ''))
  if (!m) throw new Error('缺少开头的 frontmatter')
  const meta = (parse(m[1] ?? '') ?? {}) as Record<string, unknown>
  const prompt = m[2].trim()
  if (!prompt) throw new Error('正文是空的，没有人设')
  const text = (v: unknown) => (v === undefined || v === null ? '' : String(v).trim())
  const tools = Array.isArray(meta.tools) ? meta.tools.map(text) : text(meta.tools).split(',').map(t => t.trim())
  const model = text(meta.model)
  return {
    id,
    name: text(meta.name) || id,
    description: text(meta.description).split('\n')[0],
    tools: 'tools' in meta ? tools.filter(Boolean) : DEFAULT_TOOLS,
    model: model && model !== 'inherit' ? model : null,
    prompt,
  }
}

export function loadAgent(dir: string, id: string): PrivateAgent {
  const path = join(dir, `${id}.md`)
  if (!existsSync(path)) throw new Error(`找不到 ${path}`)
  return parseAgent(id, readFileSync(path, 'utf8'))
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

/** What an agent's tool call gets without anyone being asked; 'ask' goes to the owner as a card. */
export function agentToolVerdict(home: string, tool: string, input: Record<string, unknown>): 'allow' | 'deny' | 'ask' {
  if (tool === 'WebSearch' || tool === 'WebFetch' || tool === `mcp__qq__${AGENT_QQ_TOOL}`) return 'allow'
  const field = FILE_TOOLS[tool]
  if (!field) return 'ask'
  const path = input[field]
  // A glob can climb out of the directory it starts in.
  const pattern = tool === 'Glob' && typeof input.pattern === 'string' ? input.pattern : ''
  if (/^[/~]/.test(pattern) || pattern.split(/[\\/{},]/).includes('..')) return 'deny'
  return insideHome(home, typeof path === 'string' ? path : '.') ? 'allow' : 'deny'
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
 * owner's counts: a transcript's user entries are also tool results, compaction
 * summaries and other agents' messages.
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
    if (from < 0 || to < from) continue
    const at = m.timestamp ? Date.parse(m.timestamp) : NaN
    return { user: text.slice(from + '<user_message>'.length, to).trim(), reply, at: Number.isNaN(at) ? null : at }
  }
  return null
}
