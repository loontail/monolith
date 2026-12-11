<script lang="ts">
  // Tests only: a chat in the centre's column, as CenterArea draws it beside a page, inside the
  // tooltips the window has (beside.dom.test.ts).
  import { Tooltip } from '@monolith/design-system';
  import type { SessionListItem } from '$lib/ipc/client';
  import ChatView from '../ChatView.svelte';

  let { chat }: { chat: SessionListItem } = $props();
</script>

<Tooltip.Provider>
  <section data-center-view="chat">
    <ChatView {chat} />
  </section>
</Tooltip.Provider>
