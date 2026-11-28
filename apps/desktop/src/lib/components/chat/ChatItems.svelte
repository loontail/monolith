<script lang="ts">
  // The rows of a chat's menu in the side bar, its ⋯ and its right click alike: Pin to the top (or
  // Unpin), Fork, Export and, after a line, Archive. An item that cannot run now stays and says why;
  // Rename is the chat's own header's (F2). A tile that says why its chat stopped offers no Fork:
  // nothing on an error offers another way to go on (hard constraint 5). Each runs on the user's
  // click only.
  import { chatMenu, hasConversation, type ChatMenuId } from '$lib/chat/menu';
  import { Menu, type IconComponent } from '$lib/components/ui';
  import { Archive, Download, GitFork, Pin, PinOff } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { chatActions, projectMeta, sessions } from '$lib/stores';
  import { focusAfterLeaving, forkAndFocus } from './focus';

  let {
    chat,
    pinned,
    fork = true,
    close,
  }: { chat: SessionListItem; pinned: boolean; fork?: boolean; close: () => void } = $props();
  const t = i18n.t;

  const ICONS: Partial<Readonly<Record<ChatMenuId, IconComponent>>> = {
    fork: GitFork,
    export: Download,
    archive: Archive,
  };

  let id = $derived(chat.session.id);
  let session = $derived(sessions.get(id));
  let entries = $derived(
    chatMenu({
      archived: chat.session.archived,
      available: sessions.available,
      started: hasConversation(session, chat.session.title),
      working:
        session !== undefined &&
        (session.working || session.sending || session.pending !== null || session.state === 'starting'),
    }).filter((entry) => ICONS[entry.id] !== undefined && (fork || entry.id !== 'fork')),
  );

  function run(which: ChatMenuId, event: Event): void {
    if (which === 'fork') {
      // The menu stays with the row's spinner until the new chat opened, which takes the keys.
      event.preventDefault();
      void forkAndFocus(id, null, close);
    } else if (which === 'export') void chatActions.exportMarkdown(id);
    else if (which === 'archive') void chatActions.archive(id).then((done) => done && focusAfterLeaving());
  }
</script>

<Menu.Item
  icon={pinned ? PinOff : Pin}
  iconSize={16}
  onselect={() => void projectMeta.pinChat(chat.session.projectId, id, !pinned)}
>
  {t(pinned ? 'shell.side.unpinChat' : 'shell.side.pinChat')}
</Menu.Item>
{#each entries as entry (entry.id)}
  {#if entry.id === 'archive'}<Menu.Divider />{/if}
  <Menu.Item
    icon={ICONS[entry.id]}
    iconSize={16}
    why={entry.why ? t(entry.why) : undefined}
    busy={entry.id === 'fork' && chatActions.branchingId === id}
    onselect={(event) => run(entry.id, event)}
  >
    {t(entry.label)}
  </Menu.Item>
{/each}
