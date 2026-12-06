// What scripts/scroll-bench.mjs reads from a trace of a scroll: a small trace written here holds one
// of each event it counts, inside the gesture and outside it.
// Run: node --test scripts/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measure } from './scroll-bench.mjs';

const RENDERER = 10;
const GPU = 20;
const [MAIN, COMPOSITOR, WORKER, GPU_MAIN] = [1, 2, 3, 21];

/** A trace of a gesture marked from 1 ms to 30 ms, its first scroll at 2 ms (µs, as Chromium's). */
function trace() {
  const at = (ts, name, more = {}) => ({ ts, name, pid: RENDERER, tid: COMPOSITOR, ph: 'I', ...more });
  const report = (ts, frame_sequence, state, frame_type) =>
    at(ts, 'PipelineReporter', { ph: 'b', args: { frame_reporter: { frame_sequence, state, frame_type } } });
  return [
    { name: 'TracingStartedInBrowser', ph: 'I', ts: 0, pid: 1, args: { data: { frames: [{ processId: RENDERER }] } } },
    { name: 'process_name', ph: 'M', pid: GPU, args: { name: 'GPU Process' } },
    { name: 'thread_name', ph: 'M', pid: RENDERER, tid: MAIN, args: { name: 'CrRendererMain' } },
    { name: 'thread_name', ph: 'M', pid: RENDERER, tid: COMPOSITOR, args: { name: 'Compositor' } },
    { name: 'thread_name', ph: 'M', pid: RENDERER, tid: WORKER, args: { name: 'CompositorTileWorker1' } },
    { name: 'thread_name', ph: 'M', pid: GPU, tid: GPU_MAIN, args: { name: 'CrGpuMain' } },
    at(1_000, 'TimeStamp', { tid: MAIN, args: { data: { message: 'scroll-bench:start' } } }),
    // Before the first scroll: not counted.
    at(1_500, 'DrawFrame'),
    at(1_600, 'RasterTask', { tid: WORKER, ph: 'X', dur: 5_000 }),
    at(2_000, 'ScrollTree::ScrollBy', { ph: 'X', dur: 10 }),
    ...[0, 6_000, 12_000, 18_000, 24_000, 30_000].map((ts) => at(ts, 'BeginFrame')),
    ...[2_000, 8_000, 14_000, 26_000].map((ts) => at(ts, 'DrawFrame')),
    report(2_000, 1, 'STATE_PRESENTED_ALL'),
    report(8_000, 2, 'STATE_PRESENTED_PARTIAL', 'FORKED'),
    report(8_000, 2, 'STATE_PRESENTED_ALL'),
    report(14_000, 3, 'STATE_DROPPED'),
    report(14_000, 3, 'STATE_DROPPED', 'FORKED'),
    report(26_000, 4, 'STATE_PRESENTED_ALL'),
    at(20_000, 'ScrollJankV4', {
      ph: 'b',
      args: {
        scroll_jank_v4: {
          is_janky: true,
          missed_vsyncs_per_jank_reason: [{ missed_vsyncs: 1 }, { missed_vsyncs: 2 }],
        },
      },
    }),
    at(21_000, 'ScrollJankV4', { ph: 'b', args: { scroll_jank_v4: { is_janky: false } } }),
    at(3_000, 'RunTask', { tid: MAIN, ph: 'X', dur: 2_000 }),
    // Two frames of the main thread, one scroll event (and a wheel event, not counted).
    at(3_050, 'ProxyMain::BeginMainFrame', { tid: MAIN, ph: 'X', dur: 900 }),
    at(9_050, 'ProxyMain::BeginMainFrame', { tid: MAIN, ph: 'X', dur: 900 }),
    at(3_060, 'EventDispatch', { tid: MAIN, ph: 'X', dur: 10, args: { data: { type: 'scroll' } } }),
    at(3_070, 'EventDispatch', { tid: MAIN, ph: 'X', dur: 10, args: { data: { type: 'wheel' } } }),
    // Three frames drawn, one while new content was required.
    at(2_000, 'LayerTreeHostImpl::CalculateRenderPasses', { ph: 'X', dur: 50, args: { RequiresHighResToDraw: true } }),
    at(8_000, 'LayerTreeHostImpl::CalculateRenderPasses', { ph: 'X', dur: 50, args: { RequiresHighResToDraw: false } }),
    at(14_000, 'LayerTreeHostImpl::CalculateRenderPasses', { ph: 'X', dur: 50, args: {} }),
    at(3_100, 'Blink.Paint.UpdateTime', { tid: MAIN, ph: 'X', dur: 500 }),
    at(3_200, 'PaintImage', { tid: MAIN, ph: 'X', dur: 10 }),
    at(3_300, 'PaintImage', { tid: MAIN, ph: 'X', dur: 10 }),
    at(4_000, 'RasterTask', { tid: WORKER, ph: 'X', dur: 1_000 }),
    // Clipped to the gesture's end.
    at(29_500, 'RasterTask', { tid: WORKER, ph: 'X', dur: 1_000 }),
    at(5_000, 'RasterDecoderImpl::DoRasterCHROMIUM', { pid: GPU, tid: GPU_MAIN, ph: 'X', dur: 3_000 }),
    at(5_000, 'RunTask', { pid: GPU, tid: GPU_MAIN, ph: 'X', dur: 4_000 }),
    at(30_000, 'TimeStamp', { tid: MAIN, args: { data: { message: 'scroll-bench:end' } } }),
  ];
}

test('reads the frames, the jank and the work of a scroll from the first scroll to the end of the gesture', () => {
  assert.deepEqual(measure(trace()), {
    ms: 28,
    vsync: 6,
    // Frames 1, 2 (drawn first without the main thread's update) and 4; 3 dropped, its fork not twice.
    frames: 3,
    partial: 1,
    dropped: 1,
    janky: 1,
    missedVsyncs: 3,
    p50: 6,
    p95: 12,
    longest: 12,
    long: 1,
    mainFrames: 2,
    scrollEvents: 1,
    newContent: 1,
    mainBusy: 2,
    paint: 0.5,
    paintImages: 2,
    tiles: 2,
    raster: 1.5,
    gpuRaster: 3,
    gpuBusy: 4,
  });
});

test('refuses a trace without the marks of the gesture', () => {
  const marked = trace().filter((e) => e.name !== 'TimeStamp');
  assert.throws(() => measure(marked), /marks of the gesture/);
});
