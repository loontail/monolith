<script lang="ts">
  // A chat inside an expanded project (docs/research/discovery-2026-11-22/ux-audit.md P0-6):
  // under the project's tree line, the account's avatar (W3-04, hidden with one account),
  // the state, then the title in muted, smaller type than the project's name. The open chat
  // is bright, with a short bar on the tree line. Badges come from the sidebar slots
  // (./sidebar/slots.ts). The accessible name is "title, account, state" (profiles.md 3.7,
  // T7), then what the glyphs and badges say.
  import { rowState, type ChatState } from '$lib/chats';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { CHAT_ROW_SLOTS, type ChatRowSlots } from './sidebar/slots';
  import StateIcon from './StateIcon.svelte';

  let { item, slots = CHAT_ROW_SLOTS }: { item: SessionListItem; slots?: ChatRowSlots } = $props();
  const uid = $props.id();
  const STATE_LABEL: Readonly<Record<ChatState, MessageKey>> = {
    working: 'chat.state.working',
    attention: 'chat.state.attention',
    error: 'chat.state.error',
    interrupted: 'chat.state.interrupted',
    result: 'chat.state.result',
    idle: 'chat.state.idle',
  };
  let selected = $derived(ui.chatId === item.session.id);
  let state = $derived(rowState(item, ui.unseen.has(item.session.id)));
  let name = $derived(
    [item.session.title, item.profileLabel, i18n.t(STATE_LABEL[state])].filter((s) => s !== '').join(', '),
  );
</script>

<button
  type="button"
  class={cn(
    'group relative flex h-[30px] w-full items-center gap-2 rounded-md pr-2 pl-1.5 text-left text-[12.5px] text-muted-foreground transition-colors duration-150 hover:bg-hover hover:text-foreground',
    selected && 'bg-selected text-foreground',
  )}
  aria-current={selected ? 'page' : undefined}
  aria-labelledby="{uid}-name {uid}-glyphs {uid}-trailing"
  data-chat-row={item.session.id}
  onclick={() => ui.openChat(item.session.id, item.session.projectId)}
>
  {#if selected}
    <span
      class="absolute top-[7px] bottom-[7px] -left-[7.5px] w-[2px] rounded-full bg-foreground"
      aria-hidden="true"
    ></span>
  {/if}
  {#each slots.leading as badge (badge.id)}
    <badge.component {item} />
  {/each}
  <StateIcon {state} />
  <span id="{uid}-glyphs" class="contents">
    {#each slots.glyphs as glyph (glyph.id)}
      <glyph.component {item} />
    {/each}
  </span>
  <span class="min-w-0 flex-1 truncate" aria-hidden="true">{item.session.title}</span>
  <span id="{uid}-trailing" class="contents">
    {#each slots.trailing as badge (badge.id)}
      <badge.component {item} />
    {/each}
  </span>
  <span id="{uid}-name" class="sr-only">{name}</span>
</button>
