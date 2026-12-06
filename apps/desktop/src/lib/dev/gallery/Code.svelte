<script lang="ts">
  // DEV ONLY: bars, tabs, code and diffs.
  import {
    Bar,
    Button,
    Chips,
    CodeBlock,
    DiffRow,
    DiffRows,
    IconButton,
    ResizeHandle,
    Tabs,
    type DiffLine,
  } from '$lib/components/ui';
  import { Ellipsis, X } from '$lib/components/ui/icons';

  let tab = $state('loaded');
  let mode = $state('diff');
  let width = $state(240);

  const ROWS: DiffLine[] = [
    { kind: 'context', old: 88, new: 88, text: 'pub fn resize(&self, cols: u16, rows: u16) {' },
    { kind: 'del', old: 89, new: null, text: '    self.pty.resize(cols, rows);' },
    { kind: 'add', old: null, new: 89, text: '    let (cols, rows) = size_for(cols, rows);' },
    { kind: 'add', old: null, new: 90, text: '    self.last_size.store(pack(cols, rows));' },
    { kind: 'add', old: null, new: 91, text: '    self.pty.resize(cols, rows);' },
    { kind: 'context', old: 90, new: 92, text: '}' },
    { kind: 'context', old: 91, new: 93, text: '' },
    { kind: 'fold', from: 92, count: 40 },
    { kind: 'hunk', text: '@@ -132,3 +134,3 @@ impl Session' },
    { kind: 'context', old: 132, new: 134, text: 'pub fn replay(&self) -> Replay {' },
    { kind: 'del', old: 133, new: null, text: '    Replay::new(&self.ring)' },
    {
      kind: 'add',
      old: null,
      new: 135,
      text: '    Replay::sized(&self.ring, self.last_size.load(), and_a_line_that_is_so_long_that_it_scrolls_sideways_with_its_tint())',
    },
    { kind: 'context', old: 134, new: 136, text: '}' },
    { kind: 'note', text: 'No newline at the end of the file' },
  ];
  const LONG: DiffLine[] = Array.from({ length: 400 }, (_, i) =>
    i % 7 === 3
      ? { kind: 'add', old: null, new: i + 1, text: `    let line_${i} = ${i};` }
      : { kind: 'context', old: i + 1, new: i + 1, text: `    call(${i});` },
  );
  let long = $state(false);
  const CODE = 'fn size_for(cols: u16, rows: u16) -> (u16, u16) {\n    (cols.min(1000), rows.min(500))\n}';
</script>

<!-- Pane heads, each in a box of its own as round as its pane: no line at rest; `line` for a head over a
     view that is always split, whose line meets the box's edges; what stands in its corners the pane's
     radius less its inset. -->
<div class="grid gap-2">
  <div class="overflow-hidden rounded-lg border border-line corner-lg">
    <Bar inset="chat" ends title="Clamp terminal resize" data-measure="header">
      <span class="flex-1"></span>
      <IconButton label="More" icon={Ellipsis} size="lg" corner="nested" />
    </Bar>
  </div>
  <div class="overflow-hidden rounded-lg border border-line corner-lg">
    <Bar inset="file" line title="session.rs" subtitle="crates/runtime/src">
      <span class="flex-1"></span>
      <Chips
        bind:value={mode}
        role="tabs"
        label="View"
        items={[
          { value: 'edit', label: 'Edit' },
          { value: 'diff', label: 'Diff' },
          { value: 'blame', label: 'Blame' },
        ]}
      />
    </Bar>
    <div class="flex h-8">
      <div class="w-1/3 border-r border-line surface-side"></div>
      <div class="flex-1"></div>
    </div>
  </div>
  <div class="overflow-hidden rounded-lg border border-line corner-lg">
    <Bar inset="panel" title="Context" />
  </div>
  <div class="overflow-hidden rounded-lg border border-line corner-lg">
    <Bar inset="browser"><IconButton label="Close" icon={X} size="lg" corner="nested" /></Bar>
  </div>
</div>
<!-- The tabs' foot line closes the box: its sides end on it. -->
<div class="max-w-[391px] overflow-hidden rounded-t-md border-x border-t border-line">
  <Tabs
    bind:value={tab}
    label="Context"
    items={[
      { value: 'loaded', label: 'Loaded' },
      { value: 'usage', label: 'Usage' },
      { value: 'log', label: 'Log' },
    ]}
    data-measure="tabs"
  />
</div>
<div class="flex h-16 border border-line">
  <div class="shrink-0 surface-side" style="width: {width}px"></div>
  <ResizeHandle
    axis="x"
    bind:value={width}
    min={160}
    max={400}
    default={240}
    label="Width of the list"
    class="-ml-[3px]"
    data-measure="resize"
  />
  <div class="flex-1"></div>
</div>
<DiffRows
  rows={ROWS}
  label="session.rs"
  onunfold={() => undefined}
  class="border-y border-line py-2.5"
  data-measure="diff"
/>
<DiffRows
  rows={ROWS.slice(0, 6)}
  label="session.rs without numbers"
  gutter="none"
  class="surface-card py-2"
/>
<DiffRows rows={ROWS} label="cut" cap={4} class="surface-card" />
<div class="relative">
  <DiffRow row={{ kind: 'add', old: null, new: 89, text: '    a selected row' }} selected />
</div>
<div><Button size="sm" data-open-long onclick={() => (long = !long)}>400 rows</Button></div>
{#if long}
  <DiffRows
    rows={LONG}
    label="long"
    class="max-h-[420px] overflow-y-auto border border-line"
    data-measure="diff-long"
  />
{/if}
<CodeBlock code={CODE} language="rust" data-measure="code" />
<CodeBlock
  code={CODE}
  runs={CODE.split('\n').map((text) => [
    { text: text.slice(0, 3), cls: 'syn-keyword' },
    { text: text.slice(3), cls: null },
  ])}
/>
