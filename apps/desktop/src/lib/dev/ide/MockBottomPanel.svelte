<script lang="ts">
  // DEV ONLY (W3-13 phase A2). The bottom panel under the centre (BOTTOM_PANELS in phase B):
  // Terminal (W3-15, the user's own shells, never a chat), Problems (W4-10) and Output
  // (W4-11). Hidden at start, Ctrl+` toggles it, its height is kept per project. Static.
  // `compact` is the A2 strip (28 px, 12 px labels, a line under the active tab); `pill` is
  // phase A's (36 px, pill tabs), kept for the before/after board; `headerOnly` draws just
  // the strip there.
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronUp from '@lucide/svelte/icons/chevron-up';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import Columns2 from '@lucide/svelte/icons/columns-2';
  import FileCode from '@lucide/svelte/icons/file-code';
  import Plus from '@lucide/svelte/icons/plus';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import Trash from '@lucide/svelte/icons/trash';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import X from '@lucide/svelte/icons/x';
  import { cn } from '$lib/utils';
  import { PROBLEMS, SHELL, type ShellRun } from './fixtures';
  import LineTabs from './LineTabs.svelte';

  let {
    tab,
    variant = 'compact',
    headerOnly = false,
  }: { tab: 'terminal' | 'problems'; variant?: 'compact' | 'pill'; headerOnly?: boolean } = $props();

  const TABS = [
    { id: 'terminal', label: 'Terminal' },
    { id: 'problems', label: 'Problems', count: PROBLEMS.length },
    { id: 'output', label: 'Output' },
  ];

  const TONE: Record<NonNullable<ShellRun['tone']>, string> = {
    prompt: 'text-muted-foreground',
    command: 'text-foreground',
    ok: 'text-state-done',
    dim: 'text-faint',
    bold: 'font-semibold text-foreground',
  };
  let pill = $derived(variant === 'pill');
  let icon = $derived(pill ? 'grid size-7 place-items-center' : 'grid size-6 place-items-center');
  let glyph = $derived(pill ? 'size-3.5' : 'size-[13px]');
</script>

<section
  aria-label="Panel"
  class={cn(
    'flex shrink-0 flex-col border-t border-border bg-background',
    headerOnly ? 'h-auto' : 'h-[264px]',
  )}
>
  <div class={cn('flex shrink-0 items-center gap-1 pr-1.5', pill ? 'h-9 pl-2' : 'h-7 pl-4')}>
    {#if pill}
      <div class="flex items-center gap-0.5" role="tablist">
        {#each TABS as t (t.id)}
          <span
            role="tab"
            aria-selected={t.id === tab}
            class={cn(
              'flex h-7 items-center gap-1.5 rounded-md px-2 text-[12.5px] font-medium text-muted-foreground',
              t.id === tab && 'bg-selected text-foreground',
            )}
          >
            {t.label}
            {#if t.count}
              <span
                class="rounded-full bg-hover px-1.5 text-[11px] leading-4 text-muted-foreground tabular-nums"
              >
                {t.count}
              </span>
            {/if}
          </span>
        {/each}
      </div>
    {:else}
      <LineTabs items={TABS} active={tab} />
    {/if}
    <div class="ml-auto flex items-center gap-0.5 text-faint">
      {#if tab === 'terminal'}
        <span
          class={cn(
            'flex items-center gap-1.5 rounded-md px-2 text-muted-foreground',
            pill ? 'h-7 text-[12px]' : 'h-6 text-[11.5px]',
          )}
        >
          <SquareTerminal class={glyph} /> pwsh · dardanus <ChevronDown class="size-3 text-faint" />
        </span>
        <span class={icon} title="New terminal"><Plus class={glyph} /></span>
        <span class={icon} title="Split terminal"><Columns2 class={glyph} /></span>
        <span class={icon} title="Kill terminal"><Trash class={glyph} /></span>
      {/if}
      <span class={icon} title="Maximize panel"><ChevronUp class={glyph} /></span>
      <span class={icon} title="Hide panel (Ctrl+`)"><X class={glyph} /></span>
    </div>
  </div>

  {#if headerOnly}
    <!-- The strip alone (the before/after board). -->
  {:else if tab === 'terminal'}
    <div
      class="flex min-h-0 flex-1 flex-col justify-end overflow-hidden px-4 pb-2 font-mono text-[12.5px] leading-[19px] text-body"
    >
      {#each SHELL as line, i (i)}
        <!-- Whitespace is content here (whitespace-pre): one line, never reformatted. -->
        <!-- prettier-ignore -->
        <div class="h-[19px] shrink-0 whitespace-pre">{#each line as run, j (j)}<span class={run.tone ? TONE[run.tone] : undefined}>{run.text}</span>{/each}{#if i === SHELL.length - 1}<span class="inline-block h-[15px] w-[7px] translate-y-[3px] bg-foreground/85"></span>{/if}</div>
      {/each}
    </div>
  {:else}
    <ul class="min-h-0 flex-1 overflow-hidden px-2 pb-2 text-[12.5px]">
      {#each PROBLEMS as problem (problem.file)}
        <li class="flex h-7 items-center gap-1.5 px-2 text-body">
          <FileCode class="size-3.5 text-faint" />
          {problem.file}
          <span class="text-[11.5px] text-faint">{problem.dir}</span>
        </li>
        <li class="flex h-7 items-center gap-2 pr-2 pl-7 text-body">
          {#if problem.severity === 'error'}
            <CircleX class="size-3.5 shrink-0 text-state-error" />
          {:else}
            <TriangleAlert class="size-3.5 shrink-0 text-state-attention" />
          {/if}
          <span class="min-w-0 truncate">{problem.message}</span>
          <span class="shrink-0 text-faint">{problem.source}</span>
          <span class="shrink-0 font-mono text-[11.5px] text-faint">[{problem.at}]</span>
        </li>
      {/each}
    </ul>
  {/if}
</section>
