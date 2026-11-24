<script lang="ts">
  // The Problems panel (W4-10; BOTTOM_PANELS 'problems'): what this project's language
  // servers report for the files they know, by file, errors first. A row opens its file at
  // the line; "Add to chat" puts the problem into the open chat's draft (a draft only;
  // nothing is sent, C4). Diagnostics are data (C11): shown, never acted on.
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import Info from '@lucide/svelte/icons/info';
  import MessageSquarePlus from '@lucide/svelte/icons/message-square-plus';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import X from '@lucide/svelte/icons/x';
  import { appendMention, mentionPath } from '$lib/chat/mentions';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { app, layout, notices, sessions, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import {
    problems,
    type ProblemFile,
    type ProblemItem,
    type Severity,
  } from '$lib/workspace/lsp/problems.svelte';
  import { uriPath } from '$lib/workspace/lsp/uri';
  import { openTarget } from '$lib/workspace/open';
  import type { BottomPanelProps } from '../layout/bottom-panels';

  let { visible }: BottomPanelProps = $props();
  const t = i18n.t;

  let list = $derived(problems.forProject(layout.key));
  let counts = $derived(problems.counts(layout.key));

  const LABEL: Readonly<Record<Severity, MessageKey>> = {
    1: 'problems.error',
    2: 'problems.warning',
    3: 'problems.info',
    4: 'problems.hint',
  };

  async function open(file: ProblemFile, item: ProblemItem): Promise<void> {
    const target = await file.source.resolve(file.uri);
    if (!target) {
      notices.push('info', t('problems.outside'));
      return;
    }
    openTarget(target, null, { line: item.line, asText: true, keep: true });
  }

  /** "Add to chat": the open chat of this project gets `@file`, the line and the message. */
  function addToChat(file: ProblemFile, item: ProblemItem): void {
    const id = ui.chatId;
    const chat = id ? app.chat(id) : null;
    const live = id ? sessions.get(id) : null;
    if (!id || !live || chat?.session.projectId !== file.source.projectId) {
      notices.push('info', t('problems.noChat'));
      return;
    }
    const absolute = uriPath(file.uri) ?? file.display;
    const withMention = appendMention(live.draft, mentionPath(absolute, file.source.folder));
    const source = item.source ? ` (${item.source}${item.code ? ` ${item.code}` : ''})` : '';
    sessions.editDraft(id, `${withMention}line ${item.line}: ${item.message}${source}\n`);
    notices.push('info', t('problems.added'));
  }
</script>

<div
  class="flex h-full min-h-0 flex-col bg-background text-[12.5px]"
  data-problems-panel
  data-visible={visible}
>
  <div
    class="flex h-7 shrink-0 items-center gap-3 border-b border-border px-3 text-[12px] text-muted-foreground"
  >
    <span class="font-medium text-body">{t('problems.panel')}</span>
    <span class="flex items-center gap-1 tabular-nums" data-problems-counts>
      <CircleX class="size-3 text-[var(--state-error)]" />{counts.errors}
      <TriangleAlert class="ml-1 size-3 text-[var(--state-attention)]" />{counts.warnings}
      {#if counts.others}<Info class="ml-1 size-3" />{counts.others}{/if}
    </span>
    <button
      type="button"
      class="ml-auto rounded px-1.5 py-0.5 hover:bg-hover hover:text-body"
      onclick={() => (ui.bottomPanel = 'terminal')}
    >
      {t('terminal.panel')}
    </button>
    <button
      type="button"
      class="rounded p-0.5 text-faint hover:bg-hover hover:text-body"
      aria-label={t('lsp.prompt.close')}
      onclick={() => (ui.bottomOpen = false)}
    >
      <X class="size-3.5" />
    </button>
  </div>
  {#if list.length === 0}
    <div class="flex flex-1 flex-col items-center justify-center gap-1 text-center text-[12.5px]">
      <p class="text-muted-foreground">{t('problems.empty')}</p>
      <p class="text-faint">{t('problems.emptyHint')}</p>
    </div>
  {:else}
    <div class="min-h-0 flex-1 overflow-auto py-1" role="list">
      {#each list as file (file.id)}
        <div class="px-2 pt-1 pb-0.5" role="listitem">
          <div class="flex items-center gap-2 px-1 text-[12px]">
            <span class="truncate font-medium text-body">{file.name}</span>
            <span class="truncate text-faint">{file.display}</span>
            <span class="text-faint">· {file.source.name}</span>
            <span class="ml-auto shrink-0 text-faint tabular-nums">{file.items.length}</span>
          </div>
          {#each file.items as item, i (i)}
            <div
              class="group flex items-start gap-2 rounded px-1 py-0.5 hover:bg-hover"
              data-problem={item.severity}
            >
              <button
                type="button"
                class="flex min-w-0 flex-1 items-start gap-2 text-left"
                title={t(LABEL[item.severity])}
                onclick={() => void open(file, item)}
              >
                {#if item.severity === 1}
                  <CircleX class="mt-0.5 size-3.5 shrink-0 text-[var(--state-error)]" />
                {:else if item.severity === 2}
                  <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-[var(--state-attention)]" />
                {:else}
                  <CircleAlert class="mt-0.5 size-3.5 shrink-0 text-faint" />
                {/if}
                <span class="min-w-0 flex-1 break-words whitespace-pre-wrap text-body">{item.message}</span>
                <span class={cn('shrink-0 text-[11.5px] text-faint tabular-nums')}>
                  {item.source ?? ''}{item.code ? ` ${item.code}` : ''} [{item.line}:{item.col}]
                </span>
              </button>
              <button
                type="button"
                class="shrink-0 rounded p-0.5 text-faint opacity-0 group-hover:opacity-100 hover:bg-selected hover:text-body focus-visible:opacity-100"
                title={t('problems.addToChatHint')}
                aria-label={t('problems.addToChat')}
                onclick={() => addToChat(file, item)}
                data-problem-add
              >
                <MessageSquarePlus class="size-3.5" />
              </button>
            </div>
          {/each}
        </div>
      {/each}
    </div>
  {/if}
</div>
