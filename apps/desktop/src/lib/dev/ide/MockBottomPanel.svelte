<script lang="ts">
  // DEV ONLY (W3-13 phase A). The bottom panel under the centre (BOTTOM_PANELS in phase B):
  // Terminal (W3-15, the user's own shells, never a chat), Problems (W4-10) and Output
  // (W4-11). Hidden at start, Ctrl+` toggles it, its height is kept per project. Static.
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

  let { tab }: { tab: 'terminal' | 'problems' } = $props();

  const TABS = [
    { id: 'terminal', label: 'Terminal' },
    { id: 'problems', label: 'Problems', count: PROBLEMS.length },
    { id: 'output', label: 'Output' },
  ] as const;

  const TONE: Record<NonNullable<ShellRun['tone']>, string> = {
    prompt: 'text-muted-foreground',
    command: 'text-foreground',
    ok: 'text-state-done',
    dim: 'text-faint',
    bold: 'font-semibold text-foreground',
  };
</script>

<section aria-label="Panel" class="flex h-[264px] shrink-0 flex-col border-t border-border bg-background">
  <div class="flex h-9 shrink-0 items-center gap-1 pr-1.5 pl-2">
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
          {#if 'count' in t}
            <span
              class="rounded-full bg-hover px-1.5 text-[11px] leading-4 text-muted-foreground tabular-nums"
            >
              {t.count}
            </span>
          {/if}
        </span>
      {/each}
    </div>
    <div class="ml-auto flex items-center gap-0.5 text-faint">
      {#if tab === 'terminal'}
        <span class="flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted-foreground">
          <SquareTerminal class="size-3.5" /> pwsh · dardanus <ChevronDown class="size-3 text-faint" />
        </span>
        <span class="grid size-7 place-items-center" title="New terminal"><Plus class="size-3.5" /></span>
        <span class="grid size-7 place-items-center" title="Split terminal">
          <Columns2 class="size-3.5" />
        </span>
        <span class="grid size-7 place-items-center" title="Kill terminal"><Trash class="size-3.5" /></span>
      {/if}
      <span class="grid size-7 place-items-center" title="Maximize panel">
        <ChevronUp class="size-3.5" />
      </span>
      <span class="grid size-7 place-items-center" title="Hide panel (Ctrl+`)"><X class="size-3.5" /></span>
    </div>
  </div>

  {#if tab === 'terminal'}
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
