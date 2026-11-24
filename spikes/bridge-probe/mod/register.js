// Monolith S2 bridge spike: the observe-only bridge mod (docs/brief.md A.4, §3.9).
//
// A fixed template: the harness copies this file byte for byte into the generated
// plugin as hooks/register.js. Per-session values come only from $.env.get of literal
// MONOLITH_* names (brief A.4; B2 MOD-38: "$.env.get needs a string-literal name",
// plugins__mods__api.md:422 "Write the name as a string literal").
//
// Rules this file follows (B2 corrections win over the brief):
// - It hooks only observation events and returns next(e) / yield* next(e) unchanged
//   (plugins__mods__events.md:17-26 "To observe an event without changing it, do your
//   work and return next(e)").
// - It never hooks a gating event (tool.call, tool.run, tool.check, prompt.submit,
//   agent.spawn): since 2.1.299 mod hooks on blockable events fail closed (B2 CLM-13).
// - It never hooks http.fetch or any other mods API call event, and never a wildcard:
//   an http.fetch hook also receives Claude Code's own model requests
//   (plugins__mods__reference.md:214-229; B2 MOD-63).
// - It calls only $.env.get, $.clock.every, $.http.fetch and the read-only
//   $.session.usage() (brief A.4 allowed list).
// - It never awaits the bridge inside a hook: events are buffered in module state and a
//   $.clock.every timer started in session.start flushes them with $.http.fetch
//   (plugins__mods__api.md:188-209 "Work that outlives one event ... runs on a timer you
//   start from session.start"; plugins__mods__reference.md:407 the 10 s hook limit).
// - Static-analysis rules (plugins__mods__create.md:303-310): every call is written in
//   full as $.namespace.method, $ is passed only to functions declared at the top level
//   of this file, event names are string literals, each event is registered once.
// - Payloads are recorded as shapes (field names, numbers, booleans, short strings and
//   string lengths), not full text, to keep batches small (a $.http.fetch body is at
//   most 4 MiB, plugins__mods__reference.md:415).

// Module state. Reset on every reload (B2 MOD-73), so each load has its own instance id.
const MAX_QUEUE = 2000
const MAX_BATCH = 200
const FLUSH_MS = 500
let instance = ''
let bridgeUrl = ''
let bearer = ''
let queue = []
let seq = 0
let recorded = 0
let dropped = 0
let failures = 0
let inFlight = false
let wantUsage = false

function now() {
  try {
    return Date.now()
  } catch {
    return null
  }
}

// A bounded description of a value: field names, numbers, booleans, short strings,
// and the length of long strings. Never the full text of prompts or answers.
function shape(value, depth) {
  if (value === null || value === undefined) return value === null ? null : { $undefined: true }
  const type = typeof value
  if (type === 'number' || type === 'boolean') return value
  if (type === 'string') return value.length <= 120 ? value : { $string: value.length }
  if (type !== 'object') return { $type: type }
  if (depth >= 4) return Array.isArray(value) ? { $array: value.length } : { $object: Object.keys(value).length }
  if (Array.isArray(value)) {
    const out = value.slice(0, 5).map((item) => shape(item, depth + 1))
    if (value.length > 5) out.push({ $more: value.length - 5 })
    return out
  }
  const out = {}
  const keys = Object.keys(value)
  for (let i = 0; i < keys.length; i += 1) {
    if (i >= 40) {
      out.$moreKeys = keys.length - 40
      break
    }
    out[keys[i]] = shape(value[keys[i]], depth + 1)
  }
  return out
}

function record(name, e, extra) {
  recorded += 1
  if (queue.length >= MAX_QUEUE) {
    queue.shift()
    dropped += 1
  }
  const item = { n: recorded, name, at: now(), e: shape(e, 0) }
  if (extra !== undefined) item.extra = shape(extra, 0)
  queue.push(item)
}

// Sends one batch. Called from the timer and, fire-and-forget, from session.end; never
// awaited inside a hook. A failed POST is counted, not retried (brief §3.4 spirit: no
// retry loops; the transcript is the recovery path, B2 MOD-74).
async function flush($) {
  if (inFlight || queue.length === 0 || bridgeUrl === '') return
  inFlight = true
  const events = queue.splice(0, MAX_BATCH)
  seq += 1
  const body = JSON.stringify({ instance, seq, recorded, dropped, failures, events })
  try {
    // plugins__mods__api.md:420 "$.http.fetch: fetch(url, init) over http or https. It
    // resolves to { status, ok, headers, text } once the body is read."
    const response = await $.http.fetch(bridgeUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: bearer },
      body,
    })
    if (!response || !response.ok) failures += 1
  } catch {
    failures += 1
  } finally {
    inFlight = false
  }
}

// Reads $.session.usage() outside any event (spike question: does it work?).
// plugins__mods__reference.md:246 "usage() returns { startedAt, context, rateLimits, cost }".
async function sample($) {
  if (!wantUsage) return
  wantUsage = false
  try {
    const usage = await $.session.usage()
    record('session.usage()', usage)
  } catch (error) {
    record('session.usage() failed', { message: String((error && error.message) || error).slice(0, 200) })
  }
}

async function tick($) {
  await sample($)
  await flush($)
}

export function register(on) {
  // plugins__mods__reference.md:149 "Once for each loaded mod, before the first prompt,
  // and again after a reload of that mod." Claude Code waits for this hook
  // (plugins__mods__api.md:15), so it only reads two variables and starts the timer.
  on('session.start', async ($, e, next) => {
    instance = Math.random().toString(36).slice(2, 10)
    const port = await $.env.get('MONOLITH_BRIDGE_PORT')
    const token = await $.env.get('MONOLITH_BRIDGE_TOKEN')
    if (typeof port === 'string' && /^[0-9]{1,5}$/.test(port) && typeof token === 'string' && token.length > 0) {
      bridgeUrl = 'http://127.0.0.1:' + port + '/mod/batch'
      bearer = 'Bearer ' + token
      // plugins__mods__api.md:192 "$.clock.every and $.clock.after take the place of
      // setInterval and setTimeout, with the delay in milliseconds first".
      $.clock.every(FLUSH_MS, () => tick($))
    }
    record('session.start', e)
    return next(e)
  })

  // plugins__mods__events.md:300 "turn.start: A turn begins. Observe."
  on('turn.start', async ($, e, next) => {
    record('turn.start', e)
    return next(e)
  })

  // plugins__mods__events.md:304-317: a turn.step hook is an async generator;
  // "yield* next(e) forwards the response as it streams and evaluates to the finished
  // result". The pieces are forwarded untouched; only result.usage is read
  // (plugins__mods__events.md:322). The result is returned unchanged.
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    record('turn.step', e, result ? { usage: result.usage, serverToolUses: result.serverToolUses, keys: Object.keys(result) } : null)
    return result
  })

  // plugins__mods__events.md:302 "turn.complete: The turn ended ... e.isAborted ...
  // e.answer ... e.usage". Observe only: never return { text }.
  on('turn.complete', async ($, e, next) => {
    record('turn.complete', e)
    wantUsage = true
    return next(e)
  })

  // plugins__mods__reference.md:153 session.append: once for each row the conversation
  // keeps. Not a blockable event; recorded as a shape only.
  on('session.append', async ($, e, next) => {
    record('session.append', e)
    return next(e)
  })

  // plugins__mods__reference.md:155 "session.measure: After each turn, and when a plan
  // limit's percent used changes. next(e)".
  on('session.measure', async ($, e, next) => {
    record('session.measure', e)
    return next(e)
  })

  // plugins__mods__reference.md:156 "session.stop: The user stops Claude ... Requires
  // Claude Code v2.1.326 or later. next(e)".
  on('session.stop', async ($, e, next) => {
    record('session.stop', e)
    return next(e)
  })

  // plugins__mods__reference.md:150 session.end; all session.end hooks share the 1.5 s
  // SessionEnd budget (plugins__mods__reference.md:410), so the last flush is started
  // and not awaited.
  on('session.end', async ($, e, next) => {
    record('session.end', e)
    flush($)
    return next(e)
  })
}
