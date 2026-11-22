<script lang="ts">
  // The chat view frame (docs/design/ui-v2.md 2.5): header, Terminal | Chat | Split, and the
  // tabbed side panel. Session internals arrive with the Phase 2 runtime; until then the
  // panes say plainly that nothing is connected.
  import Columns2 from '@lucide/svelte/icons/columns-2';
  import MessageSquare from '@lucide/svelte/icons/message-square';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import { ToggleGroup } from 'bits-ui';
  import type { Component } from 'svelte';
  import { chatState, safeColor } from '$lib/chats';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { app, ui } from '$lib/stores';
  import { CHAT_MODES, type ChatMode } from '$lib/stores/ui.svelte';
  import RightPanel from './RightPanel.svelte';
  import StateIcon from './StateIcon.svelte';

  let { chat }: { chat: SessionListItem } = $props();

  const t = i18n.t;
  const modeLabel: Record<ChatMode, MessageKey> = {
    terminal: 'chat.mode.terminal',
    chat: 'chat.mode.chat',
    split: 'chat.mode.split',
  };
  const modeIcon: Record<ChatMode, Component<{ class?: string }>> = {
    terminal: SquareTerminal,
    chat: MessageSquare,
    split: Columns2,
  };
  const stateLabel = {
    working: 'chat.state.working',
    attention: 'chat.state.attention',
    error: 'chat.state.error',
    done: 'chat.state.done',
    idle: 'chat.state.idle',
  } as const satisfies Record<string, MessageKey>;

  let project = $derived(app.project(chat.session.projectId));
  let state = $derived(chatState(chat.session.status));
</script>

{#snippet pane(kind: 'terminal' | 'chat')}
  <div
    class="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-border px-6 text-center {kind ===
    'terminal'
      ? 'bg-black font-mono'
      : 'bg-card'}"
  >
    {#if kind === 'terminal'}
      <SquareTerminal class="size-5 text-faint" />
      <p class="max-w-72 font-sans text-[13px] text-muted-foreground">{t('chat.terminal.placeholder')}</p>
    {:else}
      <MessageSquare class="size-5 text-faint" />
      <p class="max-w-72 text-[13px] text-muted-foreground">{t('chat.chat.placeholder')}</p>
    {/if}
  </div>
{/snippet}

<div class="flex h-full min-h-0">
  <section class="@container/chat flex min-w-0 flex-1 flex-col" aria-labelledby="chat-title">
    <header class="flex h-14 shrink-0 items-center gap-4 border-b border-border px-5">
      <div class="min-w-0 flex-1">
        <h1 id="chat-title" class="truncate text-[15px] leading-5 font-semibold text-foreground select-text">
          {chat.session.title}
        </h1>
        <p
          class="flex min-w-0 items-center gap-1.5 overflow-hidden text-[12px] leading-5 whitespace-nowrap text-muted-foreground"
        >
          <span class="min-w-0 truncate">{project?.name ?? chat.projectPath}</span>
          <span class="text-faint" aria-hidden="true">·</span>
          <span class="flex min-w-0 items-center gap-1.5" title={t('chat.account')}>
            <span
              class="size-1.5 rounded-full"
              style:background={safeColor(chat.profileColor)}
              aria-hidden="true"
            ></span>
            {chat.profileLabel}
          </span>
          <span class="text-faint" aria-hidden="true">·</span>
          <span class="flex min-w-0 items-center gap-1">
            <StateIcon {state} class="size-3" />
            {t(stateLabel[state])}
          </span>
        </p>
      </div>

      <ToggleGroup.Root
        type="single"
        value={ui.chatMode}
        onValueChange={(value) => {
          if (value) ui.chatMode = value as ChatMode;
        }}
        aria-label={t('chat.mode')}
        class="flex h-8 shrink-0 items-center gap-0.5 rounded-lg border border-border bg-hover p-0.5"
      >
        {#each CHAT_MODES as mode (mode)}
          {@const Icon = modeIcon[mode]}
          <ToggleGroup.Item
            value={mode}
            title={t(modeLabel[mode])}
            class="flex h-[26px] items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground data-[state=on]:bg-selected data-[state=on]:text-foreground data-[state=on]:shadow-[inset_0_0_0_1px_var(--border)]"
          >
            <Icon class="size-3.5" />
            <span class="@max-[560px]/chat:sr-only">{t(modeLabel[mode])}</span>
          </ToggleGroup.Item>
        {/each}
      </ToggleGroup.Root>
    </header>

    <div class="flex min-h-0 flex-1 flex-col gap-3 p-4">
      <div class="flex min-h-0 flex-1 gap-3">
        {#if ui.chatMode !== 'chat'}{@render pane('terminal')}{/if}
        {#if ui.chatMode !== 'terminal'}{@render pane('chat')}{/if}
      </div>
      <p class="shrink-0 text-center text-[12px] text-faint">{t('chat.notConnected')}</p>
    </div>
  </section>

  {#if ui.panelOpen}
    <RightPanel />
  {/if}
</div>
