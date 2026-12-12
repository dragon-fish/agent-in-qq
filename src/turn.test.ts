import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { InboundGroupMessage } from './qq.js'
import { routeGroupMessage } from './turn.js'

const atMe = (openid: string, bot = false) =>
  ({
    id: 'm',
    group: 'g',
    content: ' hi',
    author: { openid, name: openid, bot },
    mentions: [],
    atEvent: true,
    quote: null,
    attachments: [],
  }) as unknown as InboundGroupMessage

const ops = new Set(['op', 'opbot'])
const isOp = (id: string) => ops.has(id)
const route = (msg: InboundGroupMessage, open: boolean, banned: string[] = []) =>
  routeGroupMessage(msg, isOp, [], false, { open, banned: id => banned.includes(id) })

test('a stranger wakes the bot only in an open group, and only a person', () => {
  assert.equal(route(atMe('x'), false), 'history')
  assert.equal(route(atMe('x'), true), 'public')
  assert.equal(route(atMe('xbot', true), true), 'history')
  assert.equal(route(atMe('op'), true), 'trigger')
  assert.equal(route(atMe('opbot', true), false), 'trigger')
})

test('a banned member wakes nothing, wherever', () => {
  assert.equal(route(atMe('x'), true, ['x']), 'history')
  assert.equal(route(atMe('op'), false, ['op']), 'history')
})

const quoteReply = (content: string, mentions: { openid: string; name: string; isYou: boolean }[] = []) =>
  ({ ...atMe('op'), atEvent: false, content, mentions }) as unknown as InboundGroupMessage
const me = { openid: 'ME', name: 'Mac·Claude', isYou: true }
const other = { openid: 'OTHER', name: 'HS4Mbot', isYou: false }
const quoted = (msg: InboundGroupMessage) => routeGroupMessage(msg, isOp, [], true, {})

test('a quote of this bot wakes it unless the reply opens by @ing someone else', () => {
  assert.equal(quoted(quoteReply('看看这个')), 'trigger')
  assert.equal(quoted(quoteReply('<@ME> 看看这个', [me])), 'trigger')
  assert.equal(quoted(quoteReply('<@OTHER> <@ME> 看看', [other, me])), 'trigger')
  assert.equal(quoted(quoteReply('<@OTHER> 看看这个', [other])), 'history')
  assert.equal(quoted(quoteReply('[@HS4Mbot] 看看这个', [other])), 'history')
  assert.equal(quoted(quoteReply('看看 <@OTHER>', [other])), 'trigger')
})
