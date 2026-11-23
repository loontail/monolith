// Summarises a watch-run.ps1 run: per phase and probe, the event volume by bucket, peaks,
// rescans, CPU and memory, plus UI batch counts for a leading-edge throttle of W ms
// simulated from the 10 ms bins. Also counts the clone's files (junctions not followed).
// Usage: node scripts/analyze-watch.mjs [<scratch>\watch]
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const run = process.argv[2] || join(process.env.LOCALAPPDATA, 'Dardanus-dev', 'scratch', 'w2-14', 'watch');
const out = join(run, 'out');
const meta = JSON.parse(readFileSync(join(out, 'phases.json'), 'utf8').replace(/^﻿/, ''));
const probes = Object.fromEntries(readdirSync(out).filter((f) => f.startsWith('watch-') && f.endsWith('.json')).map((f) => [f.slice(6, -5), JSON.parse(readFileSync(join(out, f), 'utf8'))]));
const WINDOWS = [50, 100, 250, 500, 1000];
const mb = (b) => +(b / 1048576).toFixed(1);

function throttle(bins, fromBin, toBin, w) {
  let last = -Infinity;
  let batches = 0;
  let cur = 0;
  let maxBatch = 0;
  for (const [bin, n] of bins) {
    if (bin < fromBin || bin >= toBin) continue;
    const t = bin * 10;
    if (t >= last + w) { batches++; last = t; maxBatch = Math.max(maxBatch, cur); cur = 0; }
    cur += n;
  }
  return { batches, maxBatch: Math.max(maxBatch, cur) };
}

function phaseStats(p, ph) {
  const s0 = Math.max(0, Math.floor((ph.startMs - p.epochStartMs) / 1000));
  const s1 = Math.max(s0 + 1, Math.ceil((ph.endMs - p.epochStartMs) / 1000));
  const secs = s1 - s0;
  const ps = p.perSecond;
  const sum = (a) => a.slice(s0, s1).reduce((x, y) => x + (y || 0), 0);
  const buckets = Object.fromEntries(p.buckets.map((b, i) => [b, ps.paths.slice(s0, s1).reduce((x, row) => x + (row ? row[i] : 0), 0)]));
  const allPerSec = ps.paths.slice(s0, s1).map((row) => (row ? row.reduce((a, b) => a + b, 0) : 0));
  const srcPerSec = ps.paths.slice(s0, s1).map((row) => (row ? row[0] : 0));
  const cpu = ps.cpuMs.slice(s0, s1);
  const r = {
    secs,
    events: sum(ps.events),
    paths: buckets,
    peakPathsPerSec: Math.max(0, ...allPerSec),
    peakSrcPathsPerSec: Math.max(0, ...srcPerSec),
    rescans: sum(ps.rescans),
    errors: sum(ps.errors),
    cpuAvgPctOneCore: +((cpu.reduce((a, b) => a + b, 0) / (cpu.length * 1000)) * 100).toFixed(2),
    cpuPeakPctOneCore: +(Math.max(0, ...cpu) / 10).toFixed(1),
    privateMbMax: mb(Math.max(0, ...ps.privateBytes.slice(s0, s1))),
  };
  if (p.debounceMs) {
    r.debBatches = sum(ps.debBatches);
    r.debEvents = sum(ps.debEvents);
    r.debSrcPaths = sum(ps.debSrc);
  }
  const b0 = s0 * 100;
  const b1 = s1 * 100;
  r.uiBatchesSrcOnly = Object.fromEntries(WINDOWS.map((w) => [w, throttle(p.bins10msSrc, b0, b1, w)]));
  r.uiBatchesUnfiltered = Object.fromEntries(WINDOWS.map((w) => [w, throttle(p.bins10msAll, b0, b1, w)]));
  return r;
}

function countTree(dir) {
  const res = { files: 0, dirs: 0, junctionsOrLinks: 0 };
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let ents;
    try { ents = readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      if (e.isSymbolicLink()) res.junctionsOrLinks++;
      else if (e.isDirectory()) { res.dirs++; stack.push(join(d, e.name)); } else res.files++;
    }
  }
  return res;
}

const summary = { commit: meta.commit, cpu: meta.cpu, logical: meta.logical, phases: meta.phases, probes: {} };
for (const [label, p] of Object.entries(probes)) {
  const s = {
    roots: p.roots, debounceMs: p.debounceMs, cache: p.cache, rawWatchMs: +p.rawWatchMs.toFixed(1), debouncerWatchMs: +p.debouncerWatchMs.toFixed(1),
    privateMb: { start: mb(p.memStart?.private ?? 0), afterRawWatch: mb(p.memAfterRawWatch?.private ?? 0), afterDebouncerWatch: mb(p.memAfterDebouncerWatch?.private ?? 0), max: mb(Math.max(...p.perSecond.privateBytes)) },
    totals: { events: p.totalEvents, rescans: p.totalRescans, errors: p.totalErrors, paths: Object.fromEntries(p.buckets.map((b, i) => [b, p.totalPaths[i]])), debBatches: p.debBatches, debEvents: p.debEvents, debSrcPaths: p.debSrcPaths, debRescans: p.debRescans, debMaxBatch: p.debMaxBatch },
    errorSamples: p.errorSamples,
    kinds: p.kinds,
    phases: {},
  };
  for (const ph of meta.phases) {
    if (ph.endMs < p.epochStartMs || ph.startMs > p.epochStartMs + p.durationS * 1000) continue;
    s.phases[ph.name] = phaseStats(p, ph);
  }
  if (p.probeWrites) {
    // probe*LatencyMs: { markerNumber: ms }; marker n was written n * 5 s after the start.
    const raw = p.probeRawLatencyMs;
    const deb = p.probeDebLatencyMs;
    s.probeLatency = { writes: p.probeWrites, rawSeen: Object.keys(raw).length, debSeen: Object.keys(deb).length, debMissing: [], phases: {} };
    for (let n = 1; n <= p.probeWrites; n++) if (!(n in deb)) s.probeLatency.debMissing.push(n);
    for (const ph of meta.phases) {
      const inPh = (n) => { const t = p.epochStartMs + n * 5000; return t >= ph.startMs && t < ph.endMs; };
      const ns = Array.from({ length: p.probeWrites }, (_, i) => i + 1).filter(inPh);
      if (!ns.length) continue;
      const r = ns.filter((n) => n in raw).map((n) => raw[n]).sort((x, y) => x - y);
      const d = ns.filter((n) => n in deb).map((n) => deb[n]).sort((x, y) => x - y);
      s.probeLatency.phases[ph.name] = { n: ns.length, rawSeen: r.length, rawMedMs: r.length ? +r[r.length >> 1].toFixed(1) : null, rawMaxMs: r.length ? +r[r.length - 1].toFixed(1) : null, debSeen: d.length, debMedMs: d.length ? +d[d.length >> 1].toFixed(1) : null, debMaxMs: d.length ? +d[d.length - 1].toFixed(1) : null };
    }
  }
  if (p.rescanAtMs) s.rescanPhases = p.rescanAtMs.map((ms) => meta.phases.find((ph) => p.epochStartMs + ms >= ph.startMs && p.epochStartMs + ms < ph.endMs)?.name ?? 'outside');
  summary.probes[label] = s;
}
const repo = join(run, 'repo');
if (existsSync(repo)) {
  summary.tree = {};
  for (const sub of ['node_modules', 'apps/desktop/node_modules', 'target', '.git']) summary.tree[sub] = countTree(join(repo, sub));
  summary.tree.all = countTree(repo);
}
writeFileSync(join(out, 'summary.json'), JSON.stringify(summary, null, 1));

// A compact console view.
for (const [label, s] of Object.entries(summary.probes)) {
  console.log(`\n## ${label} (roots ${s.roots}, debounce ${s.debounceMs ?? '-'} ms, cache ${s.cache}); watch() raw ${s.rawWatchMs} ms, debouncer ${s.debouncerWatchMs} ms; private MB ${JSON.stringify(s.privateMb)}`);
  console.log(`totals ${JSON.stringify(s.totals)}`);
  if (s.errorSamples?.length) console.log(`errors ${JSON.stringify(s.errorSamples.slice(0, 3))}`);
  for (const [ph, r] of Object.entries(s.phases)) {
    console.log(`  ${ph.padEnd(16)} ${String(r.secs).padStart(4)} s  events ${r.events}  paths ${JSON.stringify(r.paths)}  peak/s ${r.peakPathsPerSec} (src ${r.peakSrcPathsPerSec})  rescans ${r.rescans}  cpu avg ${r.cpuAvgPctOneCore}% peak ${r.cpuPeakPctOneCore}%  privMB ${r.privateMbMax}` + (r.debBatches !== undefined ? `  deb batches ${r.debBatches} events ${r.debEvents} src ${r.debSrcPaths}` : ''));
    console.log(`  ${''.padEnd(16)} UI batches src-only ${WINDOWS.map((w) => `${w}:${r.uiBatchesSrcOnly[w].batches}/${r.uiBatchesSrcOnly[w].maxBatch}`).join(' ')} | unfiltered ${WINDOWS.map((w) => `${w}:${r.uiBatchesUnfiltered[w].batches}/${r.uiBatchesUnfiltered[w].maxBatch}`).join(' ')}`);
  }
  if (s.probeLatency) console.log(`  latency ${JSON.stringify(s.probeLatency)}`);
}
if (summary.tree) console.log(`\ntree ${JSON.stringify(summary.tree)}`);
console.log(`\nphases ${JSON.stringify(meta.phases.map((p) => [p.name, +((p.endMs - p.startMs) / 1000).toFixed(1), p.exitCode]))}`);
