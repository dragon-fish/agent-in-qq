import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentToolVerdict, DEFAULT_TOOLS, lastExchange, listAgents, parseAgent } from './agents.js'

test('an agent file parses as Claude Code writes it, with defaults for what it leaves out', () => {
  const a = parseAgent('nico', '---\nname: Nico\ndescription: |\n  聊天\n  第二行\ntools: Read, WebSearch\nmodel: inherit\n---\n\n你是 Nico。\n')
  assert.deepEqual(a, { id: 'nico', name: 'Nico', description: '聊天', tools: ['Read', 'WebSearch'], model: null, prompt: '你是 Nico。' })
  const bare = parseAgent('x', '---\n---\n人设')
  assert.equal(bare.name, 'x')
  assert.deepEqual(bare.tools, DEFAULT_TOOLS)
  assert.throws(() => parseAgent('x', '没有 frontmatter'))
  assert.throws(() => parseAgent('x', '---\nname: x\n---\n'))
})

test('a broken file is reported and does not hide the others; homes are not agents', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agents-'))
  writeFileSync(join(dir, 'ok.md'), '---\nname: Ok\n---\n人设')
  writeFileSync(join(dir, 'bad.md'), '人设')
  mkdirSync(join(dir, 'ok'))
  const { agents, broken } = listAgents(dir)
  assert.deepEqual(agents.map(a => a.id), ['ok'])
  assert.deepEqual(broken.map(b => b.id), ['bad'])
})

test('file tools stay in the home, by any route out of it', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'agents-')))
  const home = join(base, 'nico')
  mkdirSync(home)
  mkdirSync(join(base, 'nico-other'))
  symlinkSync(base, join(home, 'link'))
  const read = (file_path: string) => agentToolVerdict(home, 'Read', { file_path })
  assert.equal(read(join(home, 'new/dir/a.md')), 'allow')
  assert.equal(read('a.md'), 'allow')
  assert.equal(read(join(base, 'nico-other/a.md')), 'deny')
  assert.equal(read(join(home, '../secret')), 'deny')
  assert.equal(read(join(home, 'link/secret')), 'deny')
  assert.equal(agentToolVerdict(home, 'Glob', { pattern: '**/*.png' }), 'allow')
  assert.equal(agentToolVerdict(home, 'Glob', { pattern: '../*' }), 'deny')
  assert.equal(agentToolVerdict(home, 'Glob', { pattern: '{a,../b}/*' }), 'deny')
  assert.equal(agentToolVerdict(home, 'Glob', { pattern: '/etc/*' }), 'deny')
  assert.equal(agentToolVerdict(home, 'Bash', { command: 'ls' }), 'ask')
})

test('the last exchange is the owner’s last words and the final reply, not tool traffic', () => {
  const user = (text: string, timestamp?: string) => ({ type: 'user', message: { content: [{ type: 'text', text }] }, timestamp })
  const assistant = (...content: unknown[]) => ({ type: 'assistant', message: { content } })
  const wrapped = (text: string) => `<turn_context>\n{}\n</turn_context>\n<user_message>\n${text}\n</user_message>`
  const said = lastExchange([
    user(wrapped('早')),
    assistant({ type: 'text', text: '早呀' }),
    user(wrapped('讲个故事'), '2026-12-25T14:00:00Z'),
    assistant({ type: 'text', text: '我找找' }, { type: 'tool_use', name: 'WebSearch' }),
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'x' }] } },
    assistant({ type: 'text', text: '从前……' }),
    user('/compact'),
  ])
  assert.deepEqual(said, { user: '讲个故事', reply: '从前……', at: Date.parse('2026-12-25T14:00:00Z') })
  assert.equal(lastExchange([user('摘要')]), null)
  assert.equal(lastExchange([user(wrapped('在吗'))])!.reply, null)
})
