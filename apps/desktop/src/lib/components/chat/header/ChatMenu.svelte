<script lang="ts">
  // The chat menu: Rename, Fork, Export, Archive; of
  // an archived chat Rename, Export, Unarchive and Delete…. An item that cannot run now stays and
  // says why. Fork keeps the menu open with its spinner until the new chat opened.
  import { chatMenu, hasConversation, type ChatMenuId } from '$lib/chat/menu';
  import { IconButton, Menu, type IconComponent } from '@monolith/design-system';
  import {
    Archive,
    ArchiveRestore,
    Download,
    Ellipsis,
    GitFork,
    Pen,
    Trash2,
  } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import type { SessionListItem } from '$lib/ipc/client';
  import { chatActions, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { focusAfterLeaving, forkAndFocus } from '../focus';

  interface Props {
    chat: SessionListItem;
    session: LiveSession | undefined;
    /** Starts the title's edit in the header. */
    rename: () => void;
  }

  let { chat, session, rename }: Props = $props();
  const t = i18n.t;

  const ICONS: Readonly<Record<ChatMenuId, IconComponent>> = {
    rename: Pen,
    fork: GitFork,
    export: Download,
    archive: Archive,
    unarchive: ArchiveRestore,
    delete: Trash2,
  };

  let open = $state(false);
  let id = $derived(chat.session.id);
  let entries = $derived(
    chatMenu({
      archived: chat.session.archived,
      available: sessions.available,
      started: hasConversation(session, chat.session.title),
      working:
        session !== undefined &&
        (session.working || session.sending || session.pending !== null || session.state === 'starting'),
    }),
  );

  async function fork(event: Event): Promise<void> {
    // The menu stays with the row's spinner until the new chat opened, which then takes the keys in
    // its composer (the menu had them, and it closes with the chat it belonged to).
    event.preventDefault();
    await forkAndFocus(id, null, () => (open = false));
  }

  function run(which: ChatMenuId, event: Event): void {
    switch (which) {
      case 'rename':
        rename();
        break;
      case 'fork':
        void fork(event);
        break;
      case 'export':
        void chatActions.exportMarkdown(id);
        break;
      case 'archive':
        void chatActions.archive(id).then((done) => done && focusAfterLeaving());
        break;
      case 'unarchive':
        void chatActions.unarchive(id);
        break;
      case 'delete':
        chatActions.askDelete(id);
        break;
    }
  }
</script>

<Menu.Root kind="action" bind:open>
  <Menu.Trigger>
    {#snippet child({ props })}
      <IconButton {...props} label={t('shell.chat.menu')} icon={Ellipsis} tip={false} data-chat-menu-button />
    {/snippet}
  </Menu.Trigger>
  <Menu.Content align="end" width={POP_WIDTH.sm} label={t('shell.chat.menu')}>
    {#each entries as entry (entry.id)}
      {#if entry.divider}<Menu.Divider />{/if}
      <Menu.Item
        icon={ICONS[entry.id]}
        iconSize={16}
        danger={entry.danger}
        why={entry.why ? t(entry.why) : undefined}
        busy={entry.id === 'fork' && chatActions.branchingId === id}
        keys={entry.id === 'rename' ? 'F2' : undefined}
        onselect={(event) => run(entry.id, event)}
      >
        {t(entry.label)}
      </Menu.Item>
    {/each}
  </Menu.Content>
</Menu.Root>
