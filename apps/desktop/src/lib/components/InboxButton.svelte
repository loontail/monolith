<script lang="ts">
  // Inbox in the title bar (R3): a badge with the number of waiting interactions and a
  // popover whose rows only open the card in its chat (brief 8.4: no decisions from here).
  import Inbox from '@lucide/svelte/icons/inbox';
  import { needsYouCount } from '$lib/attention/model';
  import { cardHeadline, cardKind, permissionPayload, toolSummary, type CardKind } from '$lib/cards/model';
  import type { MessageKey } from '$lib/i18n/index.svelte';
  import type { CardEntry } from '$lib/stores/sessions.svelte';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { chatState } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, sessions, ui } from '$lib/stores';
  import IconButton from './IconButton.svelte';
  import StateIcon from './StateIcon.svelte';

  const t = i18n.t;
  const kindLabel: Record<CardKind, MessageKey> = {
    permission: 'card.kind.permission',
    question: 'card.kind.question',
    plan: 'card.kind.plan',
    elicitation: 'card.kind.elicitation',
    other: 'card.kind.other',
  };
  let cards = $derived(sessions.inbox);
  // Chats with open interactions this run has no cards for (not attached yet).
  let withCards = $derived(new Set(cards.map((c) => c.request.sessionId)));
  let waiting = $derived(
    app.sessions.filter((s) => !s.session.archived && s.openInteractions > 0 && !withCards.has(s.session.id)),
  );
  // The chats that wait: the same count as the taskbar's and the tray's.
  let count = $derived(needsYouCount(cards, app.sessions));

  function line(entry: CardEntry): string {
    const kind = cardKind(entry.request.kind);
    if (kind !== 'permission') return cardHeadline(entry.request);
    const p = permissionPayload(entry.request);
    const summary = toolSummary(p.tool, p.input);
    return summary ? `${p.tool}: ${summary}` : p.tool;
  }

  function openCard(entry: CardEntry): void {
    const chat = app.chat(entry.request.sessionId);
    if (chat) ui.openChat(chat.session.id, chat.session.projectId);
    sessions.requestFocus(entry.request.id);
    ui.inboxOpen = false;
  }
</script>

<Popover.Root bind:open={ui.inboxOpen}>
  <Popover.Trigger>
    {#snippet child({ props })}
      <IconButton
        {...props}
        label={count > 0 ? t('inbox.labelCount', { count }) : t('inbox.label')}
        class="relative"
      >
        <Inbox />
        {#if count > 0}
          <span
            class="absolute top-0.5 right-0.5 grid h-[15px] min-w-[15px] place-items-center rounded-full bg-state-attention px-1 text-[10px] leading-none font-semibold text-black tabular-nums"
            aria-hidden="true"
          >
            {count > 99 ? '99+' : count}
          </span>
        {/if}
      </IconButton>
    {/snippet}
  </Popover.Trigger>
  <Popover.Content align="end" class="w-80">
    <div class="flex items-center justify-between px-3.5 pt-3 pb-2">
      <h2 class="text-[13px] font-semibold text-foreground">{t('inbox.title')}</h2>
      {#if count > 0}<span class="text-[12px] text-muted-foreground">
          {t('inbox.waiting', { count })}
        </span>{/if}
    </div>
    {#if cards.length === 0 && waiting.length === 0}
      <div class="flex flex-col items-center gap-1.5 px-6 pt-4 pb-7 text-center">
        <span class="mb-1 grid size-9 place-items-center rounded-full bg-hover text-muted-foreground">
          <Inbox class="size-4" />
        </span>
        <p class="text-[13px] text-foreground">{t('inbox.empty')}</p>
        <p class="text-[12px] text-muted-foreground">{t('inbox.emptyBody')}</p>
      </div>
    {:else}
      <ul class="max-h-80 overflow-y-auto p-1 pt-0">
        {#each cards as entry (entry.request.id)}
          {@const chat = app.chat(entry.request.sessionId)}
          <li>
            <button
              type="button"
              class="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-hover"
              onclick={() => openCard(entry)}
            >
              <StateIcon state="attention" class="mt-0.5" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[13px] text-foreground">{line(entry)}</span>
                <span class="block truncate text-[12px] text-muted-foreground">
                  {t(kindLabel[cardKind(entry.request.kind)])} · {chat?.session.title ?? ''}
                </span>
              </span>
            </button>
          </li>
        {/each}
        {#each waiting as item (item.session.id)}
          <li>
            <button
              type="button"
              class="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-hover"
              onclick={() => {
                ui.openChat(item.session.id, item.session.projectId);
                ui.inboxOpen = false;
              }}
            >
              <StateIcon state={chatState(item.session.status)} />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-[13px] text-foreground">{item.session.title}</span>
                <span class="block truncate text-[12px] text-muted-foreground">
                  {app.project(item.session.projectId)?.name ?? ''}
                </span>
              </span>
              <span class="text-[12px] text-state-attention tabular-nums">{item.openInteractions}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </Popover.Content>
</Popover.Root>
