<script lang="ts">
  // The path menu of a chat (docs/design/redesign/chat.md 2.8; a right click or Shift+F10 on a path
  // link): Open, Open in browser (an HTML file), Add to message (an `@path` in this chat's draft;
  // nothing is sent, C4), then Show in Explorer, Copy path and Copy relative path. A path outside the
  // chat's folders can only be copied. Every entry is the user's click.
  import { appendMention, mentionPath } from '$lib/chat/mentions';
  import { Menu } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser, sessions } from '$lib/stores';
  import { copyText, openWith } from '$lib/workspace/external';
  import { openTarget } from '$lib/workspace/open';
  import { isPage } from '$lib/workspace/preview';
  import type { PathMenuState } from './pathMenuState.svelte';

  let { menu, sessionId, cwd }: { menu: PathMenuState; sessionId: string; cwd: string | null } = $props();
  const t = i18n.t;

  let item = $derived(menu.item);
  let resolved = $derived(item?.resolved ?? null);
  let absolute = $derived(resolved?.display ?? item?.path ?? '');
  let name = $derived(absolute.split(/[\\/]/u).pop() ?? absolute);
  // W4-08b: whether an HTML file can open in the browser pane (nothing starts).
  $effect(() => {
    if (menu.open && resolved && isPage(name)) void browser.ensure();
  });

  function attach(): void {
    const live = sessions.get(sessionId);
    if (!resolved || !live) return;
    sessions.editDraft(sessionId, appendMention(live.draft, mentionPath(resolved.display, cwd)));
  }
</script>

<Menu.Root kind="action" bind:open={menu.open}>
  <Menu.Content at={menu.at} align="start" label={name}>
    {#if item && resolved}
      {@const r = resolved}
      {#if !r.isDir}
        <Menu.Item onselect={() => openTarget(r.target, r.stat, { line: item.line })}>
          {t('paths.menu.open')}
        </Menu.Item>
        {#if isPage(name) && browser.available}
          <Menu.Item onselect={() => browser.openFile(r.target, name)}>{t('browser.openFile')}</Menu.Item>
        {/if}
        <Menu.Item onselect={attach}>{t('paths.menu.attach')}</Menu.Item>
        <Menu.Divider />
      {/if}
      <Menu.Item onselect={() => void openWith(r.root, r.target.path, 'explorer')}>
        {t('paths.menu.explorer')}
      </Menu.Item>
      <Menu.Item onselect={() => void copyText(absolute)}>{t('paths.menu.copyPath')}</Menu.Item>
      {#if r.target.path}
        <Menu.Item onselect={() => void copyText(r.target.path.replaceAll('/', '\\'))}>
          {t('paths.menu.copyRelative')}
        </Menu.Item>
      {/if}
    {:else if item}
      <Menu.Item onselect={() => void copyText(item.path)}>{t('paths.menu.copyPath')}</Menu.Item>
    {/if}
  </Menu.Content>
</Menu.Root>
