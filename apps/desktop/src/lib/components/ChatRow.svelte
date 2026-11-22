<script lang="ts">
  // A chat inside an expanded project: state, title and the account's colour.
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
    'group flex h-8 w-full items-center gap-2 rounded-md pr-2 pl-8 text-left text-[13px] text-body transition-colors duration-150 hover:bg-hover hover:text-foreground',
    selected && 'bg-selected text-foreground',
  )}
  aria-current={selected ? 'page' : undefined}
  onclick={() => ui.openChat(item.session.id, item.session.projectId)}
>
  <span class="min-w-0 flex-1 truncate">{item.session.title}</span>
  <StateIcon state={chatState(item.session.status)} />
  <span
    class="size-1.5 shrink-0 rounded-full"
    style:background={safeColor(item.profileColor)}
    title={item.profileLabel}
    aria-hidden="true"
  ></span>
</button>
