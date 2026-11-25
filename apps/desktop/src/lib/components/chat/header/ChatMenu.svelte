<script lang="ts">
  // The chat menu (docs/design/redesign/chat.md 2.3): Rename, Branch, Open in terminal, Export,
  // Archive; of an archived chat Rename, Export, Unarchive and Delete…. An item that cannot run now
  // stays and says why. Branch keeps the menu open with its spinner until the new chat opened.
  import { chatMenu, hasConversation, type ChatMenuId } from '$lib/chat/menu';
  import { IconButton, Menu, type IconComponent } from '$lib/components/ui';
  import {
    Archive,
    ArchiveRestore,
    Branch,
    Download,
    Ellipsis,
    Pen,
    Terminal,
    Trash2,
  } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { chatActions, sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';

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
    branch: Branch,
    terminal: Terminal,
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
      // Today's agent resumes a conversation in its own program.
      terminalResume: true,
    }),
  );

  async function branch(event: Event): Promise<void> {
    // The menu stays with the row's spinner until the new chat opened.
    event.preventDefault();
    await chatActions.branch(id);
    open = false;
  }

  function run(which: ChatMenuId, event: Event): void {
    switch (which) {
      case 'rename':
        rename();
        break;
      case 'branch':
        void branch(event);
        break;
      case 'terminal':
        void chatActions.openTerminal(id);
        break;
      case 'export':
        void chatActions.exportMarkdown(id);
        break;
      case 'archive':
        void chatActions.archive(id);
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
      <IconButton {...props} label={t('shell.chat.menu')} icon={Ellipsis} data-chat-menu-button />
    {/snippet}
  </Menu.Trigger>
  <Menu.Content align="end" width={200} label={t('shell.chat.menu')}>
    {#each entries as entry (entry.id)}
      {#if entry.divider}<Menu.Divider />{/if}
      <Menu.Item
        icon={ICONS[entry.id]}
        iconSize={16}
        danger={entry.danger}
        why={entry.why ? t(entry.why) : undefined}
        busy={entry.id === 'branch' && chatActions.branchingId === id}
        keys={entry.id === 'rename' ? 'F2' : undefined}
        onselect={(event) => run(entry.id, event)}
      >
        {t(entry.label)}
      </Menu.Item>
    {/each}
  </Menu.Content>
</Menu.Root>
