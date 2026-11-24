<script lang="ts">
  // DEV ONLY (W3-13 phase A2). The title bar's tabs. `compact` is the A2 proposal (the user
  // found phase A's tabs too big): 28 px tabs in the 44 px bar, 12 px regular text, 5 px
  // radius, a slightly lighter surface (white 6.5%) for the active tab, the close button only on the
  // active tab and on hover. `pill` is phase A's look, kept for the before/after board.
  // Every tab is role="tab", which Tauri's drag script treats as clickable (no window drag).
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import FileCode from '@lucide/svelte/icons/file-code';
  import GitCompare from '@lucide/svelte/icons/git-compare';
  import GitGraph from '@lucide/svelte/icons/git-graph';
  import Plus from '@lucide/svelte/icons/plus';
  import X from '@lucide/svelte/icons/x';
  import { rowState } from '$lib/chats';
  import StateIcon from '$lib/components/StateIcon.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { app } from '$lib/stores';
  import { cn } from '$lib/utils';
  import type { MockTab } from './scene.svelte';

  let {
    tabs,
    active,
    chat,
    overflow = 0,
    variant = 'compact',
  }: {
    tabs: readonly MockTab[];
    active: string;
    chat: SessionListItem | undefined;
    overflow?: number;
    variant?: 'compact' | 'pill';
  } = $props();

  const ICONS = { file: FileCode, diff: GitCompare, repo: GitGraph } as const;
  let pill = $derived(variant === 'pill');
  let alone = $derived(tabs.length === 1);

  function titleOf(tab: MockTab): string {
    return tab.kind === 'chat' ? (chat?.session.title ?? 'New chat') : tab.title;
  }
  function tipOf(tab: MockTab): string {
    if (tab.kind !== 'chat') return tab.title;
    const project = chat ? (app.project(chat.session.projectId)?.name ?? '') : '';
    return `${chat?.session.title ?? ''} · ${project}`;
  }
</script>

<div class="flex min-w-0 items-center gap-0.5 overflow-hidden" role="tablist" aria-label="Open tabs">
  {#each tabs as tab, i (tab.id)}
    {@const on = tab.id === active}
    {#if i === 1 && tabs[0]?.kind === 'chat'}
      <span
        class={cn('shrink-0 bg-border-strong', pill ? 'mx-0.5 h-4 w-px' : 'mx-1 h-3.5 w-px')}
        aria-hidden="true"
      ></span>
    {/if}
    <div
      role="tab"
      aria-selected={on}
      tabindex={on ? 0 : -1}
      title={tipOf(tab)}
      class={cn(
        'group/tab flex items-center whitespace-nowrap text-muted-foreground',
        pill
          ? 'h-8 gap-1.5 rounded-lg pr-1.5 pl-2.5 text-[12.5px] font-medium'
          : 'h-7 gap-1.5 rounded-[5px] pr-1 pl-2 text-[12px] hover:bg-hover hover:text-body',
        tab.kind === 'chat'
          ? cn(
              'shrink',
              pill
                ? alone
                  ? 'max-w-[420px] min-w-[132px]'
                  : 'max-w-[260px] min-w-[132px]'
                : alone
                  ? 'max-w-[280px] min-w-[112px]'
                  : 'max-w-[240px] min-w-[112px]',
            )
          : cn('shrink-[0.3]', pill ? 'max-w-[200px] min-w-[96px]' : 'max-w-[180px] min-w-[88px]'),
        on &&
          (pill ? 'bg-selected text-foreground' : 'bg-white/[0.065] text-foreground hover:bg-white/[0.065]'),
      )}
    >
      {#if tab.kind === 'chat'}
        {#if chat}<StateIcon state={rowState(chat)} class={pill ? '' : 'size-3'} />{/if}
      {:else}
        {@const Icon = ICONS[tab.kind]}
        <Icon class={cn('shrink-0 text-faint', pill ? 'size-3.5' : 'size-3')} />
      {/if}
      <span class={cn('min-w-0 truncate', tab.preview && 'italic')}>{titleOf(tab)}</span>
      {#if tab.hint}
        <span class={cn('shrink-0 text-faint', pill ? 'text-[11.5px] font-normal' : 'text-[11px]')}>
          {tab.hint}
        </span>
      {/if}
      {#if tab.kind === 'chat'}
        <!-- Pinned: no close. The menu holds today's chat-header menu and Session details. -->
        <span
          class={cn(
            'grid shrink-0 place-items-center rounded text-faint',
            pill ? 'size-5' : 'size-4',
            !on && 'opacity-0 group-hover/tab:opacity-100',
          )}
        >
          <ChevronDown class={pill ? 'size-3.5' : 'size-3'} />
        </span>
      {:else}
        {#if tab.agent}
          <span title="Changed by a chat, not reviewed" class="grid size-4 shrink-0 place-items-center">
            <Bot class="size-3 text-muted-foreground" />
          </span>
        {/if}
        {#if tab.dirty}
          <span class="grid size-4 shrink-0 place-items-center" title="Unsaved changes">
            <span class={cn('rounded-full bg-foreground/80', pill ? 'size-[7px]' : 'size-1.5')}></span>
          </span>
        {:else}
          <span
            class={cn(
              'grid size-4 shrink-0 place-items-center rounded text-faint hover:bg-hover hover:text-foreground',
              !on && 'opacity-0 group-hover/tab:opacity-100',
            )}
          >
            <X class="size-3" />
          </span>
        {/if}
      {/if}
    </div>
  {/each}
  {#if overflow > 0}
    <span
      class={cn(
        'flex shrink-0 items-center gap-0.5 text-muted-foreground',
        pill ? 'h-7 rounded-md px-2 text-[12px] ring-1 ring-border' : 'h-6 rounded-md px-1.5 text-[12px]',
      )}
      title="{overflow} more tabs"
    >
      +{overflow}<ChevronDown class="size-3" />
    </span>
  {/if}
</div>
<span
  class={cn('ml-0.5 grid shrink-0 place-items-center rounded-md text-faint', pill ? 'size-7' : 'size-6')}
  title="New tab: chat, file, browser"
>
  <Plus class={pill ? 'size-4' : 'size-3.5'} />
</span>
