<script lang="ts">
  // The Inbox until AI-3 draws it: the chats that need the user, the longest wait first. A row only
  // opens its chat and card (brief 8.4: nothing is answered here). Up and Down move, Enter opens.
  import {
    AccountAvatar,
    CardList,
    EmptyState,
    ErrorState,
    ItemRow,
    LoadingState,
    PageBody,
  } from '$lib/components/ui';
  import { accountLetter } from '$lib/accounts/names';
  import { waitingCard } from '$lib/attention/inbox';
  import { cardHeadline, cardKind, permissionPayload, toolSummary } from '$lib/cards/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { plainTitle } from '$lib/layout/title';
  import { app, sessions, ui, waitingChats } from '$lib/stores';
  import { chatTitle, type TabViewProps } from '../shell/registry';
  import { readAgain } from '../shell/start';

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

  function onkeydown(event: KeyboardEvent & { currentTarget: HTMLElement }): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-inbox-row]')];
    const at = rows.findIndex((row) => row === document.activeElement);
    const next = rows[event.key === 'ArrowDown' ? at + 1 : Math.max(0, at - 1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (the keys of its rows) -->
<div class="flex h-full min-h-0 flex-col surface-ground" {onkeydown} data-inbox>
  <PageBody width={720}>
    <h1 class="text-page text-fg">{t('shell.tab.inbox')}</h1>
    <CardList density="page" label={t('inbox.needsYou')} busy={app.loading && app.loaded}>
      {#if !app.loaded}
        <LoadingState scale="row" />
      {:else if !app.chatsRead}
        <ErrorState
          scale="row"
          text={t('inbox.failed')}
          actions={[{ label: t('ui.tryAgain'), busy: app.loading, onclick: () => void readAgain() }]}
        />
      {:else}
        {#each waiting as chat (chat.session.id)}
          <ItemRow
            mark="needsYou"
            title={plainTitle(headline(chat))}
            detail={chatTitle(chat)}
            onclick={() => open(chat)}
            data-inbox-row={chat.session.id}
          >
            {#snippet trailing()}
              <AccountAvatar
                letter={accountLetter(chat.profileLabel)}
                color={chat.profileColor}
                size={20}
                label={chat.profileLabel}
              />
            {/snippet}
          </ItemRow>
        {:else}
          <EmptyState scale="row" text={t('inbox.empty')} />
        {/each}
      {/if}
    </CardList>
  </PageBody>
</div>
