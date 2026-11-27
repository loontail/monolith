<script lang="ts">
  // The Agents panel (docs/design/redesign/agents-inbox.md 2.1, 2.2): who works for the chat of the
  // first tab, on what, right now. A file tab shows the panel of the chat open on the left.
  import { EmptyState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { PanelContext } from '../shell/registry';
  import AgentsBody from './AgentsBody.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;
</script>

{#if context.chat}
  {#key context.chat.session.id}
    <AgentsBody chat={context.chat} />
  {/key}
{:else}
  <EmptyState text={t('shell.panel.noChat')} />
{/if}
