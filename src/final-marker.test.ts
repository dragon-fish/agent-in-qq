import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FINAL, FINAL_MARKER, FinalMarkerSplitter, stripFinalMarker } from './final-marker.js'

/** Feed deltas through one splitter, flushing at the end; marker positions become '|'. */
function run(deltas: string[]): string {
  const s = new FinalMarkerSplitter()
  const out = deltas.flatMap((d) => s.push(d))
  out.push(s.flush())
  return out.map((p) => (p === FINAL ? '|' : p)).join('')
}

test('a marker on its own line is cut out where it stood', () => {
  assert.equal(run([`进度说明。\n\n${FINAL_MARKER}结论。`]), '进度说明。\n\n|结论。')
})

test('a marker split across deltas is still found, and nothing of it leaks', () => {
  const at = 7
  assert.equal(run(['前文\n', FINAL_MARKER.slice(0, at), FINAL_MARKER.slice(at), '后文']), '前文\n|后文')
  assert.equal(run(['前文\n<', '|final_', 'message|>后文']), '前文\n|后文')
})

test('only a marker opening a line counts: one mentioned in a sentence stays text', () => {
  const inline = `标记是 \`${FINAL_MARKER}\`，独占一行才算。`
  assert.equal(run([inline]), inline)
  assert.equal(run(['说明：', FINAL_MARKER, '。']), `说明：${FINAL_MARKER}。`)
  assert.equal(run([FINAL_MARKER, '一开头就是结论']), '|一开头就是结论')
})

test('text that only looks like the start of the marker is given back', () => {
  assert.equal(run(['a <| b']), 'a <| b')
  assert.equal(run(['比较 x <', '|y']), '比较 x <|y')
  assert.equal(run(['结尾是 <|fin']), '结尾是 <|fin')
})

test('a held tail is released by flush, not lost; one not opening a line is never held', () => {
  const s = new FinalMarkerSplitter()
  assert.deepEqual(s.push('abc\n<|'), ['abc\n'])
  assert.equal(s.flush(), '<|')
  assert.equal(s.flush(), '')
  assert.deepEqual(s.push('x abc<|'), ['x abc<|'])
})

test('the non-streamed path drops markers that open a line, and only those', () => {
  assert.equal(stripFinalMarker(`甲\n${FINAL_MARKER}乙`), '甲\n乙')
  assert.equal(stripFinalMarker(`${FINAL_MARKER}乙`), '乙')
  assert.equal(stripFinalMarker(`甲 ${FINAL_MARKER} 乙`), `甲 ${FINAL_MARKER} 乙`)
})
