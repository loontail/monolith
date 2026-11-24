<script lang="ts">
  // DEV ONLY (W3-13 phase A2). A static picture of W3-14's editor in a file tab: the path,
  // a calm note when a chat changed the file (W4-03's attribution and review), the code with
  // a change bar on the lines the chat wrote, and the editor footer. A path link from the chat
  // opens it at its line (`goTo`), marked for a moment. Not an editor.
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import { highlight, type Run } from '$lib/chat/highlight';
  import { cn } from '$lib/utils';
  import type { MockFile } from './fixtures';

  let {
    file,
    chatTitle,
    dirty = false,
    goTo = null,
  }: { file: MockFile; chatTitle: string; dirty?: boolean; goTo?: number | null } = $props();

  /** The highlighted runs split into lines. */
  function linesOf(text: string, lang: string): Run[][] {
    const runs = highlight(lang, text) ?? [{ text, token: null }];
    const out: Run[][] = [[]];
    for (const run of runs) {
      const parts = run.text.split('\n');
      parts.forEach((part, i) => {
        if (i > 0) out.push([]);
        if (part) out.at(-1)?.push({ text: part, token: run.token });
      });
    }
    if (out.at(-1)?.length === 0) out.pop();
    return out;
  }

  let lines = $derived(linesOf(file.text, file.lang));
  let crumbs = $derived(file.path.split('/'));
  let agent = $derived(new Set(file.agentLines ?? []));
  let changed = $derived(file.agentLines?.length ?? 0);
  let cursor = $derived(goTo ? { line: goTo, col: 1 } : file.cursor);
</script>

<div class="flex h-full min-h-0 flex-col bg-background">
  <div class="flex h-8 shrink-0 items-center gap-3 border-b border-border px-4 text-[12px]">
    <nav class="flex shrink-0 items-center gap-1 text-faint" aria-label="Path">
      {#each crumbs as crumb, i (i)}
        {#if i > 0}<ChevronRight class="size-3 shrink-0" />{/if}
        <span class={cn(i === crumbs.length - 1 && 'text-muted-foreground')}>{crumb}</span>
      {/each}
    </nav>
    {#if changed > 0}
      <div
        class="ml-auto flex min-w-0 items-center gap-1.5 text-muted-foreground"
        title="Changed by {chatTitle}"
      >
        <Bot class="size-3.5 shrink-0" />
        <span class="truncate">{chatTitle}</span>
        <span class="shrink-0 text-faint">· 2 min ago</span>
        <span
          class="ml-1 flex h-6 shrink-0 items-center rounded-md px-2 font-medium text-foreground ring-1 ring-border-strong"
        >
          Review {changed}
        </span>
      </div>
    {/if}
  </div>

  <div class="min-h-0 flex-1 overflow-hidden py-2 font-mono text-[12.5px] leading-5">
    {#each lines as line, i (i)}
      {@const n = i + 1}
      {@const current = cursor?.line === n}
      <div class={cn('flex', current && (goTo ? 'bg-white/[0.07]' : 'bg-white/[0.035]'))}>
        <span class={cn('w-[3px] shrink-0', agent.has(n) && 'bg-muted-foreground/70')} aria-hidden="true"
        ></span>
        <span
          class={cn(
            'w-12 shrink-0 pr-4 text-right text-faint tabular-nums',
            current && 'text-muted-foreground',
          )}
        >
          {n}
        </span>
        <!-- Whitespace is content here (whitespace-pre): one line, never reformatted. -->
        <!-- prettier-ignore -->
        <span class="relative min-w-0 pr-6 whitespace-pre text-body">{#each line as run, j (j)}<span class={run.token ? `syn-${run.token}` : undefined}>{run.text}</span>{/each}{#if current && cursor}<span class="absolute top-0.5 h-4 w-0.5 bg-foreground" style:left="{cursor.col - 1}ch"></span>{/if}</span>
      </div>
    {/each}
  </div>

  <footer
    class="flex h-6 shrink-0 items-center justify-end gap-4 border-t border-border px-4 text-[11.5px] text-faint"
  >
    {#if dirty}<span class="mr-auto">Unsaved · autosave in 1 s</span>{/if}
    <span>Ln {cursor?.line ?? 1}, Col {cursor?.col ?? 1}</span>
    <span>Spaces: 4</span>
    <span>UTF-8</span>
    <span>LF</span>
    <span>Rust</span>
  </footer>
</div>
