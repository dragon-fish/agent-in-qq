import { test } from 'node:test'
import assert from 'node:assert/strict'
import { advanceFence, chunkMarkdown } from './markdown.js'

test('long fenced replies close and reopen at message boundaries', () => {
  assert.deepEqual(chunkMarkdown('```ts\n1234567890\nabcdefghij\n```\n尾声', 24), [
    '```ts\n1234567890\n```\n',
    '```ts\nabcdefghij\n```\n尾声',
  ])
})

test('a final closing fence needs no trailing newline', () => {
  const text = '```ts\nconst x = 1\n```'
  assert.deepEqual(chunkMarkdown(text, 1500), [text])
  assert.deepEqual(chunkMarkdown('```ts\nconst x = 1', 1500), ['```ts\nconst x = 1\n```\n'])
})

test('only a matching fence with sufficient length and no info closes code', () => {
  const fence = { marker: '````', info: 'md' }
  for (const line of ['```', '~~~~', '````ts', '    ````']) {
    assert.equal(advanceFence(fence, line), fence)
  }
  assert.equal(advanceFence(fence, '`````  '), null)
  assert.deepEqual(chunkMarkdown('~~~~py\nx = 1', 1500), ['~~~~py\nx = 1\n~~~~\n'])
})

test('long lines inside code preserve every character and fence language', () => {
  assert.deepEqual(chunkMarkdown('```ts\n12345678901234567890\n```', 24), [
    '```ts\n1234567890123\n```\n',
    '```ts\n4567890\n```',
  ])
})

test('ordinary prose preserves paragraph boundaries while staying within the limit', () => {
  const text = '开头\n\n' + '中文段落。'.repeat(600)
  const chunks = chunkMarkdown(text, 1500)
  assert.equal(chunks.join(''), text)
  assert(chunks.every(chunk => chunk.length <= 1500))
})

test('splitting a long line keeps emoji surrogate pairs intact', () => {
  const text = '🙂'.repeat(31)
  const chunks = chunkMarkdown(text, 15)
  assert.equal(chunks.join(''), text)
  assert(chunks.every(chunk => chunk.length <= 15))
  assert(chunks.every(chunk => chunk.isWellFormed()))
})
