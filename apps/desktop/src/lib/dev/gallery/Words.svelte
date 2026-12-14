<script lang="ts">
  // DEV ONLY: text, lines, bars and tooltips.
  import {
    CodeText,
    Crumb,
    Crumbs,
    CutText,
    Divider,
    fullText,
    Keys,
    MonoText,
    PieMeter,
    ProgressBar,
    Tip,
  } from '@monolith/design-system';
  import { FolderGit2 } from '@monolith/design-system/icons';
  import { LONG } from './long';
  import Row from './Row.svelte';

  const LINES = Array.from({ length: 8 }, (_, i) => `Line ${i + 1} of eight`);
  const nothing = () => undefined;

  const PATH = 'C:\\src\\atlas\\crates\\runtime\\src\\session\\lifecycle\\resize.rs';
</script>

<Row name="keys">
  <Keys keys={['Ctrl', 'Shift', 'G']} data-measure="keys" />
  <Keys keys={['Esc']} />
  <Keys keys={['`']} />
  <Keys keys={['Ctrl', 'K']} size="sm" data-measure="keys-sm" />
  <Keys keys={['F2']} size="sm" tone="muted" />
</Row>
<Row name="code">
  <p>Resize now goes through <CodeText>size_for</CodeText>, so the terminal never gets more.</p>
  <p class="text-label text-muted">
    In a small line, <CodeText>size_for</CodeText> is not smaller than 12.
  </p>
</Row>
<Row name="mono">
  <span>Commit <MonoText text="3f9c2ab" /> of today</span>
  <span class="w-[230px] min-w-0"><MonoText text={PATH} path /></span>
  <span class="w-[230px] min-w-0"><MonoText text="docs/a.md" path /></span>
  <p class="w-[230px]" data-narrow>Failed in <MonoText text={LONG} />.</p>
  <p class="w-[230px]" data-narrow>Failed in <CodeText>{LONG}</CodeText>.</p>
</Row>
<Row name="cut text">
  <span class="w-[160px] truncate" use:fullText>Rename symbols through the language server</span>
  <span class="w-[160px] truncate" use:fullText>Fits</span>
</Row>
<Row name="cut flush">
  <!-- The ellipsis right against a word where the cut falls on a space, a dash or a slash. -->
  <CutText text="Monolith Git host browser sign-in" class="w-[176px]" tip data-cut-sample="space" />
  <CutText text="Review the merge - conflicts first" class="w-[160px]" tip data-cut-sample="dash" />
  <CutText text="Ship it 🚀🎉 to everyone" class="w-[96px]" tip data-cut-sample="emoji" />
  <CutText text="שלום עולם, זה טקסט ארוך מאוד" class="w-[120px]" tip data-cut-sample="rtl" />
  <CutText text="Run 1111 of 1111111111 done" class="w-[150px] tabular-nums" tip data-cut-sample="digits" />
  <CutText text={PATH} at="start" class="mono w-[230px]" tip data-cut-sample="path" />
  <CutText text="Fits" class="w-[160px]" tip data-cut-sample="fits" />
</Row>
<Row name="path">
  <!-- A head's path: words, a picker at rest, under the pointer, open and with the focus, a path of links. -->
  <Crumbs>
    <CutText text="Changes" class="font-semibold" />
    <Crumb sep="/" text="atlas" />
  </Crumbs>
  <Crumbs>
    <CutText text="Changes" class="font-semibold" />
    <Crumb sep="/" text="atlas" chevron onclick={nothing} />
  </Crumbs>
  <Crumbs>
    <CutText text="Context" class="font-semibold" />
    <Crumb sep="/" text="Loaded" chevron onclick={nothing} data-force="hover" />
  </Crumbs>
  <Crumbs>
    <CutText text="Context" class="font-semibold" />
    <Crumb sep="/" text="Log" chevron onclick={nothing} aria-expanded="true" />
  </Crumbs>
  <Crumbs>
    <CutText text="Changes" class="font-semibold" />
    <Crumb sep="/" text="git-hunks" icon={FolderGit2} chevron onclick={nothing} data-force="focus-visible" />
  </Crumbs>
  <Crumbs>
    <Crumb text="…" />
    <Crumb sep="›" text="runtime" onclick={nothing} />
    <Crumb sep="›" text="src" onclick={nothing} />
  </Crumbs>
</Row>
<Row name="tooltip">
  <Tip text="25 Nov 2026, 19:42:07">
    {#snippet children({ props })}<span {...props} class="text-muted" data-tip-word>12 min</span>{/snippet}
  </Tip>
  <Tip text="Opens above" side="top" keys={['Ctrl', 'K']}>
    {#snippet children({ props })}<span {...props} class="text-muted">above</span>{/snippet}
  </Tip>
  <Tip text="Opens on the left" side="left">
    {#snippet children({ props })}<span {...props} class="text-muted" data-tip-left>left</span>{/snippet}
  </Tip>
  <Tip text="Opens on the right" side="right">
    {#snippet children({ props })}<span {...props} class="text-muted" data-tip-right>right</span>{/snippet}
  </Tip>
  <Tip text="None" off>
    {#snippet children({ props })}<span {...props} class="text-muted">none</span>{/snippet}
  </Tip>
</Row>
<Row name="bars">
  <ProgressBar value={38} label="5 hours" data-measure="bar" />
  <ProgressBar value={80} label="Week" />
  <ProgressBar value={91} label="Week" width={120} />
  <ProgressBar value={130} label="Over" width={46} />
  <ProgressBar value={60} label="Context" width="full" tone="attention" />
</Row>
<Row name="bars, on selected">
  <!-- The card at the head of a chat's account menu stands on the selected ground. -->
  <span class="grid w-[240px] gap-1.5 rounded-md bg-selected p-3">
    <ProgressBar
      value={38}
      label="5 hours"
      width="full"
      on="selected"
      tone="muted"
      data-measure="bar-selected"
    />
    <ProgressBar value={91} label="Week" width="full" on="selected" tone="attention" />
  </span>
</Row>
<Row name="pie">
  <PieMeter value={0} label="Context: none used" />
  <PieMeter value={42} label="Context: 42% used" />
  <PieMeter value={85} label="Context: 85% used" />
  <PieMeter value={42} tone="attention" label="Context: 42% used, little left before it compacts" />
  <span class="flex items-center gap-1.5 text-label tabular-nums">
    <PieMeter value={21} /><span>42k<span class="text-faint"> / 200k</span></span>
  </span>
  <span class="flex items-center gap-1.5 text-label text-attention tabular-nums">
    <PieMeter value={88} tone="attention" /><span>176k / 200k</span>
  </span>
</Row>
<Row name="divider">
  <Divider data-measure="divider" />
  <Divider label="Continued in Claude Personal, 19:42" />
  <span class="w-[258px]" data-narrow><Divider label={LONG} /></span>
  <span class="flex items-center">left<Divider vertical />right</span>
</Row>
<Row name="scroll bars">
  <!-- The bar comes over the edge while the pointer is there or the box scrolls (lib/scrollbars.ts):
       a box that scrolls keeps no room for it. -->
  <div class="h-20 w-[240px] overflow-y-auto rounded-md border border-line text-label">
    {#each LINES as line, i (line)}
      <p class="px-2 py-0.5" data-measure={i === 0 ? 'scroll-row' : undefined}>{line}</p>
    {/each}
  </div>
  <div class="h-20 w-[240px] overflow-y-auto rounded-md border border-line text-label">
    <p class="px-2 py-0.5" data-measure="scroll-row-fits">All of it shows</p>
  </div>
</Row>
