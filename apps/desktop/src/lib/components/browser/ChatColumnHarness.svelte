<script lang="ts">
  // Tests only: a chat in the centre's column of the chat (keys/column.ts `CHAT_COLUMN`), inside the
  // tooltips the window has (beside.dom.test.ts).
  import { Tooltip } from '$lib/components/ui';
  import type { SessionListItem } from '$lib/ipc/client';
  import ChatView from '../ChatView.svelte';

  let { chat }: { chat: SessionListItem } = $props();
</script>

<Tooltip.Provider>
  <section data-center-view="chat">
    <ChatView {chat} />
  </section>
</Tooltip.Provider>
