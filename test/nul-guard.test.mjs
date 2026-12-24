import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildToolResultReplacement,
  sanitizeContentBlocks,
  sanitizePostToolDecision,
  sanitizePreStepDecision,
  stripNul,
} from '../src/sanitize.js'
import { apply, repairLiveSessions } from '../index.js'

test('stripNul removes only U+0000 and leaves other control characters', () => {
  assert.equal(stripNul('a\u0000b\u001b[31m\u0000c'), 'ab\u001b[31mc')
  assert.equal(stripNul('plain'), 'plain')
})

test('sanitizeContentBlocks does not mutate frozen input and preserves non-text blocks', () => {
  const image = Object.freeze({ type: 'image', attachment: 'x' })
  const input = Object.freeze([
    Object.freeze({ type: 'text', text: 'hi\u0000there' }),
    image,
  ])
  const result = sanitizeContentBlocks(input)
  assert.equal(result.changed, true)
  assert.equal(input[0].text, 'hi\u0000there')
  assert.deepEqual(result.content, [{ type: 'text', text: 'hithere' }, image])
  assert.equal(result.content[1], image)
  assert.equal(sanitizeContentBlocks(input).changed, true)
  const clean = Object.freeze([{ type: 'text', text: 'ok' }])
  assert.equal(sanitizeContentBlocks(clean).content, clean)
})

test('post-tool sanitizer covers explicit content, fallback result content and additionalContexts', () => {
  const result = {
    content: [{ type: 'text', text: 'raw\u0000' }],
  }
  const accepted = {
    kind: 'accept',
    content: [{ type: 'text', text: 'out\u0000' }],
    additionalContexts: [{
      role: 'user',
      content: [{ type: 'text', text: 'ctx\u0000' }],
      source: { kind: 'user', changes: [{ scope: 'user-global\u0000AGENTS.md' }] },
    }],
  }
  const clean = sanitizePostToolDecision(accepted, result)
  assert.equal(clean.kind, 'accept')
  assert.deepEqual(clean.content, [{ type: 'text', text: 'out' }])
  assert.deepEqual(clean.additionalContexts[0].content, [{ type: 'text', text: 'ctx' }])
  assert.equal(clean.additionalContexts[0].source.changes[0].scope, 'user-global\u0000AGENTS.md')
  assert.equal(accepted.content[0].text, 'out\u0000')

  const inherited = sanitizePostToolDecision({ kind: 'accept' }, result)
  assert.deepEqual(inherited.content, [{ type: 'text', text: 'raw' }])

  const blocked = { kind: 'block', feedback: 'no' }
  assert.equal(sanitizePostToolDecision(blocked, result), blocked)
})

test('pre-step sanitizer cleans only message text and preserves scope metadata', () => {
  const msg = {
    role: 'user',
    content: [{ type: 'text', text: 'question\u0000' }],
    source: { kind: 'user', changes: [{ scope: 'ninfer-all\u0000AGENTS.md' }] },
    id: 'm1',
  }
  const decision = { kind: 'enter', messages: [msg], startsRequestSeries: true }
  const clean = sanitizePreStepDecision(decision)
  assert.equal(clean.messages[0].content[0].text, 'question')
  assert.equal(clean.messages[0].source.changes[0].scope, 'ninfer-all\u0000AGENTS.md')
  assert.equal(clean.startsRequestSeries, true)
  assert.equal(msg.content[0].text, 'question\u0000')
  assert.equal(sanitizePreStepDecision({ kind: 'reject' }).kind, 'reject')
})

test('buildToolResultReplacement changes only message.content and cites the shadowed seq', () => {
  const event = {
    type: 'tool/result',
    seq: 4547,
    data: {
      turn: 8,
      step: 30,
      meta: { cwd: 'C:\\work' },
      message: {
        role: 'tool',
        id: 'msg-1',
        source: { kind: 'tool', callId: 'call-1' },
        toolCallId: 'call-1',
        isError: false,
        content: [{ type: 'text', text: 'a\u0000b' }],
      },
    },
  }
  const replacement = buildToolResultReplacement(event)
  assert.deepEqual(replacement, {
    data: {
      ...event.data,
      message: { ...event.data.message, content: [{ type: 'text', text: 'ab' }] },
    },
    sourceEventSeqs: [4547],
  })
  assert.equal(event.data.message.content[0].text, 'a\u0000b')
  assert.equal(buildToolResultReplacement({ ...event, type: 'user/message' }), undefined)
})

function makeFakeSession() {
  const state = {
    seq: 0,
    nodes: [1, 2, 3],
    appended: [],
  }
  const events = new Map([
    [1, {
      type: 'user/message', seq: 1,
      data: { content: [{ type: 'text', text: 'hello' }], source: { kind: 'user', changes: [{ scope: 'user-global\u0000AGENTS.md' }] } },
      surfaceOp: 'append',
    }],
    [2, {
      type: 'tool/result', seq: 2,
      sourceEventSeqs: [1],
      data: {
        turn: 1, step: 1, meta: { cwd: 'C:\\work' },
        message: {
          role: 'tool', id: 'm2', toolCallId: 'c2', isError: false,
          source: { kind: 'tool', callId: 'c2' },
          content: [{ type: 'text', text: '\u0000\u0000binary\u0000' }],
        },
      },
      surfaceOp: 'append',
    }],
    [3, { type: 'assistant/message', seq: 3, data: { message: { content: [{ type: 'text', text: 'ok' }] } }, surfaceOp: 'append' }],
  ])
  const session = {
    id: 'session-test',
    events,
    get seq() { return state.seq },
    surface: {
      get nodes() { return state.nodes },
    },
    snapshotEvents(from, to) {
      assert.equal(to, from + 1)
      const event = events.get(from)
      return event === undefined ? [] : [event]
    },
    append(type, data, opts) {
      state.seq += 1
      state.appended.push({ type, data, opts })
      const seq = 10 + state.appended.length
      events.set(seq, { type, seq, data, ...opts })
      const start = state.nodes.indexOf(opts.surfaceOp.startSeq)
      state.nodes.splice(start, 1, seq)
      return { seq }
    },
  }
  return { session, state }
}

test('repairLiveSessions appends a canonical single-node tool/result replacement and is idempotent', () => {
  const { session, state } = makeFakeSession()
  const logs = []
  const logger = { info: (s) => logs.push(s), warn: (s) => logs.push(s) }
  const ctx = { sessions: { list: () => [session] } }
  assert.equal(repairLiveSessions(ctx, { logger }), 1)
  assert.equal(state.appended.length, 1)
  const call = state.appended[0]
  assert.equal(call.type, 'tool/result')
  assert.deepEqual(call.opts, { surfaceOp: { op: 'replace', startSeq: 2, endSeq: 2 }, sourceEventSeqs: [2] })
  assert.equal(call.data.message.content[0].text, 'binary')
  assert.deepEqual(call.data.meta, { cwd: 'C:\\work' })
  assert.equal(call.data.message.id, 'm2')
  assert.equal(call.data.message.isError, false)
  assert.equal(state.nodes.includes(2), false)
  assert.equal(state.nodes.includes(11), true)
  assert.ok(logs.some((line) => line.includes('replaced poisoned tool/result seq=2')))
  assert.equal(repairLiveSessions(ctx, { logger }), 0)
  assert.equal(state.appended.length, 1)
})

test('apply registers both hooks and repairs current live sessions', async () => {
  const { session, state } = makeFakeSession()
  const handlers = new Map()
  const ctx = {
    sessions: { list: () => [session] },
    on(event, handler) { handlers.set(event, handler) },
  }
  apply(ctx)
  assert.deepEqual([...handlers.keys()].sort(), ['agent/pre-step', 'tools/post-execute'])
  assert.equal(state.appended.length, 1)

  const toolRes = await handlers.get('tools/post-execute')(
    {}, { content: [{ type: 'text', text: 'x\u0000' }] }, async () => ({ kind: 'accept' }),
  )
  assert.deepEqual(toolRes.content, [{ type: 'text', text: 'x' }])

  const pre = await handlers.get('agent/pre-step')({}, async () => ({
    kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text: 'q\u0000' }], source: { kind: 'user' } }],
  }))
  assert.equal(pre.messages[0].content[0].text, 'q')
})
