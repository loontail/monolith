<script lang="ts">
  // A pane of the right column as the window shows it (shell/RightPanel): its head with its name,
  // the page it is at and its actions, over its view; beside the chat it is for.
  import type { Snippet } from 'svelte';
  import Bar from '../../../src/Bar.svelte';
  import Crumbs from '../../../src/Crumbs.svelte';
  import CutText from '../../../src/CutText.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import ChatPage from './ChatPage.svelte';

  let {
    chat,
    title,
    page,
    actions,
    view,
  }: { chat: SessionListItem; title: string; page?: Snippet; actions?: Snippet; view: Snippet } = $props();
</script>

<ChatPage {chat}>
  {#snippet beside()}
    <div class="relative flex min-h-0 flex-1 flex-col" data-pane>
      <Bar inset="panel" ends over>
        <Crumbs>
          <CutText text={title} class="font-semibold" />
          {@render page?.()}
        </Crumbs>
        {#if actions}<span class="ml-auto flex shrink-0">{@render actions()}</span>{/if}
      </Bar>
      <div class="flex min-h-0 flex-1 flex-col">{@render view()}</div>
    </div>
  {/snippet}
</ChatPage>
