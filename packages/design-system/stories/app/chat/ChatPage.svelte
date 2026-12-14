<script lang="ts">
  // A chat as its tab shows it (shell/views/ChatTab): the island on the frame, the chat's head over
  // the transcript, the view under it; `beside` is a panel of the right column at its first width.
  // `narrow` is the island of a narrow window.
  import type { Snippet } from 'svelte';
  import ChatView from '$lib/components/ChatView.svelte';
  import ChatHead from '$lib/components/chat/header/ChatHead.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { PANEL_WIDTH } from '$lib/stores/layout.svelte';

  let {
    chat,
    narrow = false,
    beside,
  }: { chat: SessionListItem; narrow?: boolean; beside?: Snippet } = $props();
</script>

<div class="flex h-screen gap-2 surface-window p-2">
  <div
    class={[
      'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden surface-sheet',
      narrow && 'max-w-state-details',
    ]}
    data-island
  >
    <div class="relative flex h-full min-h-0 flex-col" data-pane>
      <ChatHead {chat} over />
      <div class="h-full min-h-0" data-chat-view={chat.session.id}>
        <ChatView {chat} />
      </div>
    </div>
  </div>
  {#if beside}
    <div
      class="relative flex min-h-0 shrink-0 flex-col overflow-hidden surface-sheet"
      style:width="{PANEL_WIDTH.default}px"
      data-island
    >
      {@render beside()}
    </div>
  {/if}
</div>
