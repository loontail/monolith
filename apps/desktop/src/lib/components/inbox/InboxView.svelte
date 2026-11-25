<script lang="ts">
  // The Inbox until AI-3 draws it: the chats that need the user, the longest wait first. A row
  // only opens its chat and card (brief 8.4: nothing is answered here).
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { waitingCard } from '$lib/attention/inbox';
  import { Button } from '$lib/components/ui/button/index.js';
  import { cardHeadline, cardKind, permissionPayload, toolSummary } from '$lib/cards/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { app, sessions, ui, waitingChats } from '$lib/stores';
  import ProfileAvatar from '../ProfileAvatar.svelte';
  import type { TabViewProps } from '../shell/registry';

  let { visible }: TabViewProps = $props();
  const t = i18n.t;

  let waiting = $derived(visible ? waitingChats() : []);

  const requestOf = (chat: SessionListItem) => waitingCard(sessions.get(chat.session.id))?.id ?? null;

  /** What the chat asks: its oldest card in one line, once its events are read. */
  function headline(chat: SessionListItem): string {
    const id = requestOf(chat);
    const request = id ? sessions.card(id)?.request : undefined;
    if (!request) return t('mark.needsYou');
    if (cardKind(request.kind) !== 'permission') return cardHeadline(request);
    const p = permissionPayload(request);
    const summary = toolSummary(p.tool, p.input);
    return summary ? `${p.tool}: ${summary}` : p.tool;
  }

  function open(chat: SessionListItem): void {
    const request = requestOf(chat);
    ui.openChat(chat.session.id, chat.session.projectId);
    if (request) sessions.requestFocus(request);
  }
</script>

<section class="h-full overflow-y-auto surface-ground px-8 py-6" aria-labelledby="inbox-title" data-inbox>
  <div class="mx-auto flex w-full max-w-[720px] flex-col gap-5">
    <h1 id="inbox-title" class="text-page text-fg">{t('shell.tab.inbox')}</h1>
    <div class="flex flex-col gap-2">
      <h2 class="pl-0.5 text-base font-semibold text-fg">{t('inbox.needsYou')}</h2>
      <ul class="overflow-hidden rounded-md border border-line surface-card">
        {#if !app.chatsRead && (app.loading || !app.loaded)}
          <li class="flex h-10 items-center gap-2 px-3.5 text-base text-muted" role="status">
            <LoaderCircle class="size-4 animate-spin" />{t('inbox.loading')}
          </li>
        {:else if !app.chatsRead}
          <li class="flex items-center gap-3 px-3.5 py-2 text-base text-muted" role="alert">
            <span class="flex-1">{t('inbox.failed')}</span>
            <Button size="sm" variant="outline" onclick={() => void app.load()}>{t('inbox.again')}</Button>
          </li>
        {:else}
          {#each waiting as chat (chat.session.id)}
            <li class="not-first:border-t not-first:border-line">
              <Button
                variant="ghost"
                class="h-auto w-full justify-start gap-3 rounded-none px-3.5 py-2 text-left font-normal focus-inset"
                data-inbox-row={chat.session.id}
                onclick={() => open(chat)}
              >
                <span class="size-2 shrink-0 rounded-full dot-attention" aria-hidden="true"></span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-base text-fg">{headline(chat)}</span>
                  <span class="block truncate text-row text-muted">
                    {sessions.get(chat.session.id)?.title ?? chat.session.title}
                  </span>
                </span>
                <ProfileAvatar label={chat.profileLabel} color={chat.profileColor} size={20} />
              </Button>
            </li>
          {:else}
            <li class="flex h-10 items-center px-3.5 text-base text-muted">{t('inbox.empty')}</li>
          {/each}
        {/if}
      </ul>
    </div>
  </div>
</section>
