<script lang="ts">
  // The path menu of a chat (a right click or Shift+F10 on a path link): Open, Open in browser (an
  // HTML file), Add to message (an `@path` in this chat's draft; nothing is sent, hard constraint 4;
  // not in an archived chat, which takes no message), then Show in Explorer,
  // Copy path and Copy relative path. A path outside the chat's folders can only be copied. Every
  // entry is the user's click.
  import { appendMention, mentionPath } from '$lib/chat/mentions';
  import { Menu } from '@monolith/design-system';
  import { ArrowUpRight, Copy, FolderOpen, Globe, Paperclip } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, browser, sessions } from '$lib/stores';
  import { copyText, reveal } from '$lib/workspace/external';
  import { openResolved } from '$lib/workspace/open';
  import { isPage } from '$lib/workspace/preview';
  import type { PathMenuState } from './pathMenuState.svelte';

  let { menu, sessionId, cwd }: { menu: PathMenuState; sessionId: string; cwd: string | null } = $props();
  const t = i18n.t;

  let item = $derived(menu.item);
  let resolved = $derived(item?.resolved ?? null);
  let absolute = $derived(resolved?.display ?? item?.path ?? '');
  let name = $derived(absolute.split(/[\\/]/u).pop() ?? absolute);
  let archived = $derived(app.chat(sessionId)?.session.archived ?? false);
  // Whether an HTML file can open in the browser pane (nothing starts).
  $effect(() => {
    if (menu.open && resolved && isPage(name)) void browser.ensure();
  });

  function attach(): void {
    const live = sessions.get(sessionId);
    if (!resolved || !live || archived) return;
    sessions.editDraft(sessionId, appendMention(live.draft, mentionPath(resolved.display, cwd)));
  }
</script>

<Menu.Root kind="action" bind:open={menu.open}>
  <Menu.Content at={menu.at} align="start" label={name}>
    {#if item && resolved}
      {@const r = resolved}
      {#if !r.isDir}
        <Menu.Item icon={ArrowUpRight} onselect={() => openResolved(r, item.line)}>
          {t('paths.menu.open')}
        </Menu.Item>
        {#if isPage(name) && browser.available}
          <Menu.Item icon={Globe} onselect={() => browser.openFile(r.target, name)}>
            {t('browser.openFile')}
          </Menu.Item>
        {/if}
        {#if !archived}
          <Menu.Item icon={Paperclip} onselect={attach}>{t('paths.menu.attach')}</Menu.Item>
        {/if}
        <Menu.Divider />
      {/if}
      <Menu.Item icon={FolderOpen} onselect={() => void reveal(r.root, r.target.path)}>
        {t('paths.menu.explorer')}
      </Menu.Item>
      <Menu.Item icon={Copy} onselect={() => void copyText(absolute)}>{t('paths.menu.copyPath')}</Menu.Item>
      {#if r.target.path}
        <Menu.Item icon={Copy} onselect={() => void copyText(r.target.path.replaceAll('/', '\\'))}>
          {t('paths.menu.copyRelative')}
        </Menu.Item>
      {/if}
    {:else if item}
      <Menu.Item icon={Copy} onselect={() => void copyText(item.path)}>{t('paths.menu.copyPath')}</Menu.Item>
    {/if}
  </Menu.Content>
</Menu.Root>
