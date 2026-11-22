// Node smoke test of mod/register.js with a fake mods API (no claude needed):
//   node spikes/bridge-probe/mod/smoke.mjs
// Checks that every hook passes its event on and returns next's result unchanged, that
// turn.step forwards every streamed piece untouched, that only the allowlisted API is
// touched, and that the timer flushes a batch to the loopback URL with the bearer
// header. It does not replace `claude plugin test` (to run after U1), which exercises
// the real loader and its static analysis.

import assert from 'node:assert/strict'
import { register } from './register.js'

const ALLOWED_HOOKS = ['session.start', 'turn.start', 'turn.step', 'turn.complete', 'session.append', 'session.measure', 'session.stop', 'session.end']
const hooks = new Map()
register((name, ...rest) => {
  assert.equal(typeof name, 'string')
  assert.ok(ALLOWED_HOOKS.includes(name), 'unexpected hook ' + name)
  assert.ok(!hooks.has(name), 'registered twice: ' + name)
  hooks.set(name, rest[rest.length - 1])
  return { catch() {} }
})
assert.deepEqual([...hooks.keys()].sort(), [...ALLOWED_HOOKS].sort())

const calls = []
let timer = null
const fetches = []
const env = { DARDANUS_BRIDGE_PORT: '4242', DARDANUS_BRIDGE_TOKEN: 'a'.repeat(64) }
const api = {
  env: { get: async (n) => { calls.push('env.get:' + n); return env[n] } },
  clock: { every: (ms, fn) => { calls.push('clock.every:' + ms); timer = fn; return { cancel() {} } } },
  http: { fetch: async (url, init) => { calls.push('http.fetch'); fetches.push({ url, init }); return { status: 200, ok: true, headers: {}, text: '' } } },
  session: { usage: async () => { calls.push('session.usage'); return { startedAt: 1, context: { tokens: 1, window: 2, percent: 50 }, rateLimits: [], cost: 0 } } },
}
// Any namespace or method outside the fake API throws.
const $ = new Proxy(api, {
  get(target, ns) {
    if (!(ns in target)) throw new Error('disallowed namespace $.' + String(ns))
    return new Proxy(target[ns], { get(t, m) { if (!(m in t)) throw new Error('disallowed $.' + String(ns) + '.' + String(m)); return t[m] } })
  },
})

const frozen = (o) => Object.freeze(JSON.parse(JSON.stringify(o)))
async function passThrough(name, e) {
  const sentinel = { result: name }
  let seen = null
  const out = await hooks.get(name)($, e, async (x) => { seen = x; return sentinel })
  assert.equal(seen, e, name + ' must pass the same event object to next')
  assert.equal(out, sentinel, name + ' must return next(e) unchanged')
}

await passThrough('session.start', frozen({ surface: 'terminal', isInteractive: false }))
assert.ok(timer, 'session.start starts the flush timer')
await passThrough('turn.start', frozen({ turnId: 't1' }))
await passThrough('session.append', frozen({ door: 'prompt', message: { role: 'user', content: [{ type: 'text', text: 'x'.repeat(500) }] } }))

// turn.step: an async generator that must forward every piece and the final result.
const pieces = [{ kind: 'text', index: 0, text: 'a' }, { kind: 'text', index: 0, text: 'b' }]
const final = Object.freeze({ answer: 'ab', usage: { input_tokens: 3, output_tokens: 2 }, toolUses: [] })
const e = frozen({ turnId: 't1', index: 0, model: 'haiku', messageCount: 1 })
let stepSeen = null
async function* next(x) { stepSeen = x; for (const p of pieces) yield p; return final }
const gen = hooks.get('turn.step')($, e, next)
const got = []
let step = await gen.next()
while (!step.done) { got.push(step.value); step = await gen.next() }
assert.equal(stepSeen, e, 'turn.step passes the same event to next')
assert.deepEqual(got, pieces)
for (let i = 0; i < pieces.length; i += 1) assert.equal(got[i], pieces[i], 'pieces are forwarded as the same objects')
assert.equal(step.value, final, 'turn.step returns the result unchanged')

await passThrough('turn.complete', frozen({ turnId: 't1', isAborted: false, answer: 'ab', durationMs: 5, usage: null }))
await passThrough('session.measure', frozen({ kind: 'turn' }))
await passThrough('session.stop', frozen({}))

await timer()
assert.equal(fetches.length, 1, 'the timer flushes one batch')
const f = fetches[0]
assert.equal(f.url, 'http://127.0.0.1:4242/mod/batch')
assert.equal(f.init.method, 'POST')
assert.equal(f.init.headers['content-type'], 'application/json')
assert.equal(f.init.headers.authorization, 'Bearer ' + 'a'.repeat(64))
const batch = JSON.parse(f.init.body)
const names = batch.events.map((x) => x.name)
assert.deepEqual(names, ['session.start', 'turn.start', 'session.append', 'turn.step', 'turn.complete', 'session.measure', 'session.stop', 'session.usage()'])
assert.ok(!f.init.body.includes('x'.repeat(200)), 'long strings are recorded as lengths only')
assert.equal(batch.events[3].extra.usage.input_tokens, 3)

await passThrough('session.end', frozen({ reason: 'other' }))
await new Promise((r) => setImmediate(r))
assert.equal(fetches.length, 2, 'session.end starts a final flush without awaiting it')

const used = [...new Set(calls.map((c) => c.split(':')[0]))].sort()
assert.deepEqual(used, ['clock.every', 'env.get', 'http.fetch', 'session.usage'])
console.log('mod smoke test: PASS (' + hooks.size + ' hooks, ' + fetches.length + ' batches, API used: ' + used.join(', ') + ')')
