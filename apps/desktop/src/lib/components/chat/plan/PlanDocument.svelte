<script lang="ts">
  // A chat's plan as a document, a `doc` tab of the chat: the
  // latest plan the agent asked to approve, or the one a record or a card opened while no newer plan
  // came; Copy and Save as Markdown. While the plan's card is open, the same card stands at the
  // bottom, so it can be answered here, without the plan's first lines and Open the plan: the page
  // shows it whole over the card. The text comes from the chat's events: a restored tab reads them
  // again. Nothing here reaches the CLI but that card's answer, on the user's click.
  import {
    CopyButton,
    CutText,
    EmptyState,
    ErrorState,
    IconButton,
    LoadingState,
  } from '@monolith/design-system';
  import { Download } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TabRef } from '$lib/layout/strip';
  import { app, notices, sessions } from '$lib/stores';
  import CardDock from '../../cards/CardDock.svelte';
  import Markdown from '../../markdown/Markdown.svelte';
  import HeaderBar from '../../shell/HeaderBar.svelte';
  import { chatTitle } from '../../shell/registry';
  import { exportMarkdown, planFileName } from './save';

  let { tab, visible }: { tab: TabRef; visible: boolean } = $props();
  const t = i18n.t;

  let chat = $derived(tab.chatId ? app.chat(tab.chatId) : undefined);
  let session = $derived(chat ? sessions.get(chat.session.id) : undefined);

  // The chat's events are read when the tab first shows, so a restored one finds its plan.
  $effect(() => {
    if (visible && chat) void sessions.open(chat.session.id);
  });

  let plan = $derived.by(() => {
    const timeline = session?.timeline;
    if (!timeline) return null;
    const pick = session?.parts.view.planPick;
    const picked = pick && pick.versions === timeline.plans.length ? timeline.planOf(pick.key) : null;
    return picked ?? timeline.plan;
  });
  let card = $derived(plan?.requestId ? sessions.card(plan.requestId) : undefined);
  let open = $derived(card && (card.status === 'open' || card.status === 'sending') ? card : null);
  let failed = $derived(session?.attachError ?? null);
  let loading = $derived(!plan && failed === null && session?.loaded !== true);

  async function save(): Promise<void> {
    if (!plan) return;
    const result = await exportMarkdown(plan.text, planFileName(plan.text));
    if (result === 'failed') notices.push('error', t('card.doc.saveFailed'));
  }
</script>

<div class="flex h-full min-h-0 flex-col" data-chat-column data-doc="plan">
  <HeaderBar>
    <span class="shrink-0 font-semibold">{t('record.plan')}</span>
    <CutText text={chatTitle(chat)} class="shrink-[999] text-muted" />
    {#snippet end()}
      {#if plan}
        <!-- 32 high and the island's 14 less 6 round, Save in the island's corner (`Bar` `ends`). -->
        <CopyButton text={plan.text} size="lg" corner="nested" data-plan-copy />
        <IconButton
          label={t('card.doc.save')}
          icon={Download}
          size="lg"
          corner="nested"
          onclick={() => void save()}
          data-plan-save
        />
      {/if}
    {/snippet}
  </HeaderBar>
  {#if loading && !plan && !failed}
    <LoadingState scale="page" />
  {:else if plan || failed}
    <div class="min-h-0 flex-1 overflow-y-auto">
      {#if plan}
        <!-- In the chat's column: its text starts and ends where the dock's card does. -->
        <article class="mx-auto w-full max-w-chat px-6 py-page-y select-text" data-plan-text>
          <Markdown text={plan.text} />
        </article>
      {:else if failed}
        <div class="mx-auto w-full max-w-chat px-6 py-page-y">
          <ErrorState
            scale="panel"
            title={t('chat.failed')}
            text={failed.message}
            actions={[
              { label: t('line.retry'), onclick: () => chat && void sessions.reload(chat.session.id) },
            ]}
          />
        </div>
      {/if}
    </div>
  {:else}
    <!-- The page's own state, centred in what is left under the header. -->
    <EmptyState scale="page" text={t('card.doc.empty')} />
  {/if}
  {#if session && open}
    <div class="mx-auto grid w-full max-w-chat shrink-0 grid-cols-[minmax(0,1fr)] px-6 pb-section" data-dock>
      <CardDock {session} entry={open} {visible} underPlan />
    </div>
  {/if}
</div>
