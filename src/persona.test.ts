import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_TOOLS, loadMcp, loadPersona, ownSkills, personaGrants, personaToolVerdict } from './persona.js'

test('.env adds tools and skills to the usual ones, and a skill name cannot be a path', () => {
  assert.deepEqual(personaGrants({}), { tools: DEFAULT_TOOLS, skills: [] })
  assert.deepEqual(personaGrants({ QQ_PERSONA_EXTRA_TOOLS: 'Bash, Read', QQ_PERSONA_SKILLS: 'comfort' }), {
    tools: [...DEFAULT_TOOLS, 'Bash', 'Skill'],
    skills: ['comfort'],
  })
  assert.throws(() => personaGrants({ QQ_PERSONA_SKILLS: '../evil' }))
})

test('a soul is kept as written, and one missing or empty starts over blank', () => {
  const home = mkdtempSync(join(tmpdir(), 'persona-'))
  const path = join(home, 'soul.md')
  const blank = loadPersona(home).soul
  assert.equal(readFileSync(path, 'utf8').trim(), blank)
  writeFileSync(path, '我是尼可。\n')
  assert.equal(loadPersona(home).soul, '我是尼可。')
  writeFileSync(path, ' \n')
  assert.equal(loadPersona(home).soul, blank)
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
  assert.equal(read(join(home, '../.env')), 'deny')
  assert.equal(read(join(home, 'link/.env')), 'deny')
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

test('a server in mcp.json asks unless autoAllow covers the tool', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'persona-')))
  assert.deepEqual(loadMcp(base), { servers: {}, free: new Set() })
  const save = (mcpServers: object) => writeFileSync(join(base, 'mcp.json'), JSON.stringify({ mcpServers }))
  save({ draw: { command: 'x', autoAllow: true }, notes: { type: 'http', url: 'https://n', autoAllow: ['read'] }, other: { command: 'y' } })
  const { servers, free } = loadMcp(base)
  assert.deepEqual(servers.draw, { command: 'x' })
  const verdict = (tool: string) => personaToolVerdict(base, tool, {}, [], free)
  assert.equal(verdict('mcp__draw__generate'), 'allow')
  assert.equal(verdict('mcp__notes__read'), 'allow')
  assert.equal(verdict('mcp__notes__write'), 'ask')
  assert.equal(verdict('mcp__other__x'), 'ask')
  assert.equal(verdict('mcp__draw-2__x'), 'ask')
  save({ qq: { command: 'x' } })
  assert.throws(() => loadMcp(base))
  save({ draw: { command: 'x', autoAllow: 'all' } })
  assert.throws(() => loadMcp(base))
})

test('the skills it wrote are listed by description, none from outside the home', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'persona-')))
  const home = join(base, 'home')
  mkdirSync(home)
  assert.equal(ownSkills(home), '')
  for (const dir of ['home/skills/tea', 'outside']) {
    mkdirSync(join(base, dir), { recursive: true })
    writeFileSync(join(base, dir, 'SKILL.md'), `---\nname: x\ndescription: about ${dir}\n---\nbody`)
  }
  symlinkSync(join(base, 'outside'), join(home, 'skills/out'))
  const listed = ownSkills(home)
  assert.match(listed, /skills\/tea\/SKILL\.md`: about home\/skills\/tea/)
  assert.doesNotMatch(listed, /outside|body/)
})
