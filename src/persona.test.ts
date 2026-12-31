import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_TOOLS, parsePersona, personaToolVerdict } from './persona.js'

test('a persona file parses as Claude Code writes an agent, with defaults for what it leaves out', () => {
  const p = parsePersona('---\nname: Nico\ndescription: |\n  聊天\n  第二行\ntools: Read, WebSearch\nmodel: inherit\n---\n\n你是 Nico。\n')
  assert.deepEqual(p, { name: 'Nico', description: '聊天', tools: ['Read', 'WebSearch'], skills: [], model: null, prompt: '你是 Nico。' })
  assert.deepEqual(parsePersona('---\n---\n人设').tools, DEFAULT_TOOLS)
  const more = parsePersona('---\nskills: comfort\nextra-tools: Bash, Read\n---\n人设')
  assert.deepEqual(more.tools, [...DEFAULT_TOOLS, 'Bash', 'Skill'])
  assert.deepEqual(more.skills, ['comfort'])
})

test('a persona file that cannot be used is refused', () => {
  assert.throws(() => parsePersona('---\nskills: ../evil\n---\n人设'))
  assert.throws(() => parsePersona('没有 frontmatter'))
  assert.throws(() => parsePersona('---\nname: x\n---\n'))
})

test('file tools stay in the home, by any route out of it', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'persona-')))
  const home = join(base, 'home')
  mkdirSync(home)
  mkdirSync(join(base, 'home-other'))
  symlinkSync(base, join(home, 'link'))
  const read = (file_path: string) => personaToolVerdict(home, 'Read', { file_path })
  assert.equal(read(join(home, 'new/dir/a.md')), 'allow')
  assert.equal(read('a.md'), 'allow')
  assert.equal(read(join(base, 'home-other/a.md')), 'deny')
  assert.equal(read(join(home, '../persona.md')), 'deny')
  assert.equal(read(join(home, 'link/persona.md')), 'deny')
  assert.equal(read('~/x'), 'deny')
  const glob = (input: Record<string, unknown>) => personaToolVerdict(home, 'Glob', input)
  assert.equal(glob({ pattern: '**/*.png' }), 'allow')
  assert.equal(glob({ pattern: '../*' }), 'deny')
  assert.equal(glob({ pattern: '{a,../b}/*' }), 'deny')
  assert.equal(glob({ pattern: '/etc/*' }), 'deny')
  assert.equal(glob({ pattern: '*', path: '~' }), 'deny')
})

test('skills are read-only, and tools beyond the usual ones ask', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'persona-')))
  const [home, skill] = [join(base, 'home'), join(base, 'skill')]
  mkdirSync(home)
  mkdirSync(skill)
  const file_path = join(skill, 'SKILL.md')
  assert.equal(personaToolVerdict(home, 'Read', { file_path }, [skill]), 'allow')
  assert.equal(personaToolVerdict(home, 'Write', { file_path }, [skill]), 'deny')
  assert.equal(personaToolVerdict(home, 'Bash', { command: 'ls' }), 'ask')
  assert.equal(personaToolVerdict(home, 'mcp__qq__qq_command', { command: '/mode' }), 'ask')
})
