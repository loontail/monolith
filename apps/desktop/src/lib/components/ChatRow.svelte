<script lang="ts">
  // A chat inside an expanded project (docs/research/discovery-2026-11-22/ux-audit.md P0-6):
  // under the project's tree line, the state first, then the title in muted, smaller type
  // than the project's name, then the account's colour. The open chat is bright, with a
  // short bar on the tree line.
  import { chatState, safeColor } from '$lib/chats';
  import type { SessionListItem } from '$lib/ipc/client';
  import { ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import StateIcon from './StateIcon.svelte';

  let { item }: { item: SessionListItem } = $props();
  let selected = $derived(ui.chatId === item.session.id);
</script>

<button
  type="button"
  class={cn(
    'group relative flex h-[30px] w-full items-center gap-2 rounded-md pr-2 pl-1.5 text-left text-[12.5px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground',
    selected && 'bg-selected text-foreground',
  )}
  aria-current={selected ? 'page' : undefined}
  data-chat-row={item.session.id}
  onclick={() => ui.openChat(item.session.id, item.session.projectId)}
>
  {#if selected}
    <span
      class="absolute top-[7px] bottom-[7px] -left-[7.5px] w-[2px] rounded-full bg-foreground"
      aria-hidden="true"
    ></span>
  {/if}
  <StateIcon state={chatState(item.session.status)} />
  <span class="min-w-0 flex-1 truncate">{item.session.title}</span>
  <span
    class="size-1.5 shrink-0 rounded-full opacity-80"
    style:background={safeColor(item.profileColor)}
    title={item.profileLabel}
    aria-hidden="true"
  ></span>
</button>
