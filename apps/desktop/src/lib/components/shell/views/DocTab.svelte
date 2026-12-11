<script lang="ts">
  // A read-only document of a chat, by its name (`doc:<chat>:<name>`): its plan.
  // A name this build does not know says it is gone.
  import { CutText, EmptyState } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app } from '$lib/stores';
  import PlanDocument from '../../chat/plan/PlanDocument.svelte';
  import HeaderBar from '../HeaderBar.svelte';
  import { chatTitle, tabTitle, type TabViewProps } from '../registry';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  let chat = $derived(tab.chatId ? app.chat(tab.chatId) : undefined);
  let name = $derived(tab.id.split(':').at(-1));
</script>

{#if chat && name === 'plan'}
  <PlanDocument {tab} {visible} />
{:else}
  <div class="flex h-full min-h-0 flex-col">
    <HeaderBar>
      <CutText text={tabTitle(tab)} class="font-semibold" />
      <CutText text={chatTitle(chat)} class="shrink-[999] text-muted" />
    </HeaderBar>
    <EmptyState scale="page" text={t('shell.tab.docGone')} />
  </div>
{/if}
