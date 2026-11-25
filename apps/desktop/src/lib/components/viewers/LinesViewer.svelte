<script lang="ts">
  // Large texts and logs (W3-06b; ide §6, ide-program §2.3): the core indexes the lines
  // (`fs_line_index`, a 1 GB log in well under a second) and hands out 500 at a time
  // (`fs_read_lines`); only the lines in view are in the page. ANSI colours are drawn,
  // every other escape sequence is dropped. "Follow" keeps the end in view and reads again
  // when the file grows (the root's watcher, while the tab shows). JSON Lines read here too.
  import ArrowDownToLine from '@lucide/svelte/icons/arrow-down-to-line';
  import { Channel } from '@tauri-apps/api/core';
  import { untrack } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { FsChangeBatch } from '$lib/ipc/bindings';
  import { look } from '$lib/theme.svelte';
  import { cn } from '$lib/utils';
  import { workspace } from '$lib/workspace';
  import { ansiInk, ansiLine, ansiStart, type AnsiRun } from '$lib/workspace/ansi';
  import { extensionOf } from '$lib/workspace/preview';
  import type { ViewerProps } from './types';

  let { root, target, stat, visible, line = null }: ViewerProps = $props();
  const t = i18n.t;

  const ROW = 20;
  const CHUNK = 500;

  let total = $state(0);
  let bytes = $state(untrack(() => stat.size));
  let encoding = $state('');
  let failed = $state<string | null>(null);
  let chunks = $state.raw<Record<number, AnsiRun[][]>>({});
  let scrollTop = $state(0);
  let height = $state(400);
  let follow = $state(untrack(() => extensionOf(target.path) === 'log'));
  let scroller = $state<HTMLElement | undefined>();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- which chunks were asked for, not state
  let asked = new Set<number>();

  async function index(): Promise<boolean> {
    try {
      const r = await workspace.fsLineIndex(root.id, target.path);
      if (r.status !== 'ok') {
        failed = r.error.code === 'binary' ? t('layout.viewer.binary') : t('layout.viewer.failed');
        return false;
      }
      total = r.data.lines;
      bytes = r.data.bytes;
      encoding = r.data.encoding;
      return true;
    } catch {
      failed = t('layout.viewer.failed');
      return false;
    }
  }

  async function chunk(n: number): Promise<void> {
    if (asked.has(n)) return;
    asked.add(n);
    try {
      const r = await workspace.fsReadLines(root.id, target.path, n * CHUNK, CHUNK);
      if (r.status !== 'ok') return;
      const style = ansiStart();
      // Every line through the parser: it also shows control characters as tokens.
      const lines = r.data.lines.map((text) => ansiLine(text, style));
      chunks = { ...chunks, [n]: lines };
      if (r.data.total > total) total = r.data.total;
    } catch {
      asked.delete(n);
    }
  }

  function toEnd(): void {
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }

  $effect(() => {
    void index().then((ok) => {
      if (!ok) return;
      if (line && line > 0 && scroller) scroller.scrollTop = Math.max(0, (line - 1) * ROW - height / 3);
      else if (follow) queueMicrotask(toEnd);
    });
  });

  // While the tab shows and Follow is on: the root's changes to this file read the end again.
  $effect(() => {
    if (!visible || !follow) return;
    let watch: number | null = null;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let channel: Channel<FsChangeBatch>;
    try {
      channel = new Channel<FsChangeBatch>();
    } catch {
      // No core to watch with (the dev mocks): Follow keeps the end in view only.
      return;
    }
    channel.onmessage = (batch) => {
      const mine = batch.rescan || batch.changes.some((c) => c.path === target.path);
      if (!mine || timer) return;
      timer = setTimeout(() => {
        timer = null;
        const last = Math.floor(Math.max(0, total - 1) / CHUNK);
        void index().then(() => {
          // The last chunk (and any new one) reads again.
          asked = new Set([...asked].filter((n) => n < last));
          void chunk(last).then(() => queueMicrotask(toEnd));
        });
      }, 250);
    };
    void workspace
      .wsWatch(root.id, channel)
      .then((r) => {
        if (r.status === 'ok') {
          if (gone) void workspace.wsUnwatch(r.data);
          else watch = r.data;
        }
      })
      .catch(() => {});
    return () => {
      gone = true;
      if (timer) clearTimeout(timer);
      if (watch !== null) void workspace.wsUnwatch(watch);
    };
  });

  let from = $derived(Math.max(0, Math.floor(scrollTop / ROW) - 20));
  let to = $derived(Math.min(total, Math.ceil((scrollTop + height) / ROW) + 20));
  $effect(() => {
    for (let c = Math.floor(from / CHUNK); c <= Math.floor(Math.max(from, to - 1) / CHUNK); c++)
      void chunk(c);
  });
  let shown = $derived(Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k));
  let gutter = $derived(Math.max(48, String(total).length * 8 + 24));

  function onscroll(e: Event & { currentTarget: HTMLElement }): void {
    const el = e.currentTarget;
    scrollTop = el.scrollTop;
    // Scrolling up from the end stops following.
    if (follow && el.scrollTop + el.clientHeight < el.scrollHeight - ROW * 2) follow = false;
  }
</script>

<div class="flex h-full min-h-0 flex-col" data-lines-viewer>
  {#if failed}
    <p class="p-6 text-base text-muted" role="status">{failed}</p>
  {:else}
    <div
      bind:this={scroller}
      bind:clientHeight={height}
      class="relative min-h-0 flex-1 overflow-auto font-mono text-code select-text"
      {onscroll}
    >
      <div class="relative min-w-full" style:height="{total * ROW}px">
        {#each shown as i (i)}
          {@const runs = chunks[Math.floor(i / CHUNK)]?.[i % CHUNK]}
          <div
            class={cn('absolute left-0 flex w-max min-w-full', line === i + 1 && 'bg-selected')}
            style:top="{i * ROW}px"
            style:height="{ROW}px"
            data-line={i + 1}
          >
            <span
              class="sticky left-0 shrink-0 surface-ground pr-4 text-right leading-5 text-faint tabular-nums select-none"
              style:width="{gutter}px"
            >
              {i + 1}
            </span>
            <!-- prettier-ignore -->
            <span class="pr-6 leading-5 whitespace-pre text-fg">{#if runs}{#each runs as run, j (j)}{@const ink = ansiInk(run, look.theme)}<span style:color={ink.color} style:background-color={ink.background} style:font-weight={run.bold ? '600' : undefined} style:font-style={run.italic ? 'italic' : undefined} style:text-decoration={run.underline ? 'underline' : undefined}>{run.text}</span>{/each}{/if}</span>
          </div>
        {/each}
      </div>
    </div>
  {/if}
  <footer
    class="flex h-7 shrink-0 items-center gap-1.5 border-t border-line px-3 text-caption text-faint tabular-nums"
  >
    <button
      type="button"
      class={cn(
        'flex items-center gap-1 rounded-xs px-1.5 py-0.5 hover:bg-hover hover:text-fg',
        follow && 'text-fg',
      )}
      aria-pressed={follow}
      title={t('preview.lines.followHint')}
      data-follow={follow}
      onclick={() => {
        follow = !follow;
        if (follow) toEnd();
      }}
    >
      <ArrowDownToLine class="size-3" />{t('preview.lines.follow')}
    </button>
    <span class="flex-1"></span>
    <span>{t(total === 1 ? 'preview.lines.one' : 'preview.lines.count', { count: total })}</span>
    <span>·</span>
    <span>{formatBytes(bytes)}</span>
    {#if encoding}<span>·</span><span>{encoding}</span>{/if}
  </footer>
</div>
