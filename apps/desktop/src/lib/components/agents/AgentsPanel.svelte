<script lang="ts">
  // The Agents panel: who works for the chat of the
  // first tab, on what, right now. A file tab shows the panel of the chat open on the left. Another
  // chat leaves the panel of the one that shows until its events are read, as the chat's column does.
  import { EmptyState, Steady } from '@monolith/design-system';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ShownChat } from '../chat/shown.svelte';
  import type { PanelContext } from '../shell/registry';
  import AgentsBody from './AgentsBody.svelte';

  let { context }: { context: PanelContext } = $props();
  const t = i18n.t;
  const shown = new ShownChat(() => context.chat);
</script>

<Steady of={shown} scale="panel">
  {#snippet children({ chat })}
    {#if chat}
      {#key chat.session.id}
        <AgentsBody {chat} />
      {/key}
    {:else}
      <!-- Under the panel's glass head, as its list stands. -->
      <div class="pt-(--head-room)"><EmptyState text={t('shell.panel.noChat')} /></div>
    {/if}
  {/snippet}
</Steady>
