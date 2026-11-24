<script lang="ts">
  // The panel's Changes tab (docs/design/chat-structured.md 5): this chat's edits per file,
  // newest first, each with its diffs.
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import FileDiff from '@lucide/svelte/icons/file-diff';
  import SquareArrowOutUpRight from '@lucide/svelte/icons/square-arrow-out-up-right';
  import DiffView from '$lib/components/cards/DiffView.svelte';
  import type { ToolItem } from '$lib/chat/timeline.svelte';
  import { baseName, relativePath, totalCounts } from '$lib/chat/tools';
  import { i18n } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/tabs';
  import { layout } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { review } from '$lib/workspace/files';
  import { openReview } from '$lib/workspace/open';
  import PanelEmpty from './PanelEmpty.svelte';
  import type { PanelTabProps } from './tabs';

  let { session, cwd }: PanelTabProps = $props();

  /** This chat's edits of path as a tab beside the chat (W3-13 phase B; W4-03 deepens it). */
  function openDiff(path: string): void {
    if (!session) return;
    const full = path.replaceAll('/', '\\');
    const at = full.lastIndexOf('\\');
    const target = {
      scope: { kind: 'chat' as const, id: session.id },
      base: at > 0 ? full.slice(0, at) : full,
      path: at > 0 ? full.slice(at + 1) : '',
    };
    layout.open(
      { id: targetId('diff', target), kind: 'diff', title: baseName(path), chatId: session.id, target },
      { keep: true },
    );
  }
  const t = i18n.t;

  interface FileChanges {
    path: string;
    tools: ToolItem[];
    added: number;
    removed: number;
  }

  let files = $derived.by((): FileChanges[] => {
    // A local grouping inside a derived value, not state.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const byPath = new Map<string, FileChanges>();
    for (const tool of session?.timeline.edits ?? []) {
      const input = tool.input as Record<string, unknown> | null;
      const path = typeof input?.file_path === 'string' ? input.file_path : tool.name;
      const entry = byPath.get(path) ?? { path, tools: [], added: 0, removed: 0 };
      const counts = totalCounts(tool.diffs ?? []);
      entry.tools.push(tool);
      entry.added += counts.added;
      entry.removed += counts.removed;
      byPath.delete(path);
      byPath.set(path, entry);
    }
    return [...byPath.values()].reverse();
  });
  let openFile = $state<string | null>(null);
  let waiting = $derived(session ? review.count(session.id) : 0);
</script>

{#if files.length === 0}
  <PanelEmpty icon={FileDiff} text={t('panel.changes.empty')} />
{:else}
  <p class="flex items-center gap-2 px-4 pt-3 pb-1.5 text-[12px] text-muted-foreground">
    <span class="flex-1">
      {t(files.length === 1 ? 'changes.files.one' : 'changes.files', { count: files.length })}
    </span>
    {#if session}
      {@const id = session.id}
      <button
        type="button"
        class="h-6 rounded border border-border-strong px-2 text-foreground hover:bg-hover"
        title={t('review.openTitle')}
        data-changes-review={waiting}
        onclick={() => openReview(id, t('review.title'))}
      >
        {waiting > 0 ? t('review.open', { count: waiting }) : t('review.title')}
      </button>
    {/if}
  </p>
  <ul class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
    {#each files as file (file.path)}
      <li>
        <button
          type="button"
          class="group flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-[12.5px] hover:bg-hover"
          aria-expanded={openFile === file.path}
          title={file.path}
          onclick={() => (openFile = openFile === file.path ? null : file.path)}
        >
          <ChevronRight
            class={cn(
              'size-3.5 shrink-0 text-faint transition-transform duration-150',
              openFile === file.path && 'rotate-90',
            )}
          />
          <span class="min-w-0 flex-1 truncate">
            <span class="font-medium text-foreground">{baseName(file.path)}</span>
            <span class="ml-1.5 text-faint">
              {relativePath(file.path, cwd).split('/').slice(0, -1).join('/')}
            </span>
          </span>
          <span class="shrink-0 font-mono text-[11.5px] tabular-nums">
            <span class="text-state-done">+{file.added}</span>
            <span class="text-state-error">−{file.removed}</span>
          </span>
        </button>
        {#if openFile === file.path}
          <div class="flex flex-col gap-2 px-1 pt-1 pb-3">
            <button
              type="button"
              class="ml-1 flex items-center gap-1.5 self-start text-[12px] text-muted-foreground hover:text-foreground"
              onclick={() => openDiff(file.path)}
              data-open-diff
            >
              <SquareArrowOutUpRight class="size-3" />{t('layout.diff.open')}
            </button>
            {#each file.tools as tool (tool.key)}
              {#if tool.diffs}<DiffView
                  diffs={tool.diffs.map((d) => ({ ...d, file: relativePath(d.file, cwd) }))}
                />{/if}
            {/each}
          </div>
        {/if}
      </li>
    {/each}
  </ul>
{/if}
