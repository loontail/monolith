<script lang="ts">
  // The path menu of a chat (W3-06b; ide §8.2, ide-layout §7): for a file in the chat's
  // roots, Open, Open and keep, Attach as context (an `@path` in this chat's draft; nothing
  // is sent, C4), Open in VS Code, Cursor or Zed, Show in Explorer and the copies; for a
  // path outside them, "Open read-only…" (the system's open dialog, where the user picks the
  // file) and the copies. Every entry is the user's click.
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { appendMention, mentionPath } from '$lib/chat/mentions';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser, sessions } from '$lib/stores';
  import { copyText, openWith } from '$lib/workspace/external';
  import { isUnc } from '$lib/workspace/links';
  import { openTarget } from '$lib/workspace/open';
  import { hasTree, isPage } from '$lib/workspace/preview';
  import { pickFile } from '$lib/workspace/roots';
  import type { PathMenuState } from './pathMenuState.svelte';

  let { menu, sessionId, cwd }: { menu: PathMenuState; sessionId: string; cwd: string | null } = $props();
  const t = i18n.t;

  let anchor = $derived({
    getBoundingClientRect: () => new DOMRect(menu.at.x, menu.at.y, 0, 0),
  });
  let item = $derived(menu.item);
  let resolved = $derived(item?.resolved ?? null);
  let absolute = $derived(resolved?.display ?? item?.path ?? '');
  let name = $derived(absolute.split(/[\\/]/u).pop() ?? absolute);
  // W4-08b: whether an HTML file can open in the browser pane (nothing starts).
  $effect(() => {
    if (menu.open && resolved && isPage(name)) void browser.ensure();
  });
  let canPick = $derived(!resolved && !!item && /^[A-Za-z]:[\\/]/u.test(item.path) && !isUnc(item.path));

  function attach(): void {
    if (!resolved) return;
    const live = sessions.get(sessionId);
    if (!live) return;
    sessions.editDraft(sessionId, appendMention(live.draft, mentionPath(resolved.display, cwd)));
  }

  async function pick(): Promise<void> {
    const target = await pickFile({ kind: 'chat', id: sessionId });
    if (target) openTarget(target, null, { keep: true });
  }
</script>

<DropdownMenu.Root bind:open={menu.open}>
  <DropdownMenu.Content customAnchor={anchor} align="start" class="w-64" data-path-menu>
    {#if item && resolved}
      {@const r = resolved}
      {#if !r.isDir}
        <DropdownMenu.Item onSelect={() => openTarget(r.target, r.stat, { line: item.line })}>
          {t('paths.menu.open')}
        </DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => openTarget(r.target, r.stat, { line: item.line, keep: true })}>
          {t('paths.menu.openKeep')}
        </DropdownMenu.Item>
        {#if isPage(name) && browser.available}
          <DropdownMenu.Item onSelect={() => browser.openFile(r.target, name)} data-path-browser>
            {t('browser.openFile')}
          </DropdownMenu.Item>
        {/if}
        {#if hasTree(name, r.stat?.size)}
          <DropdownMenu.Item onSelect={() => openTarget(r.target, r.stat, { asTree: true, keep: true })}>
            {t('preview.tree.open')}
          </DropdownMenu.Item>
        {/if}
        <DropdownMenu.Item onSelect={attach} data-path-attach>{t('paths.menu.attach')}</DropdownMenu.Item>
        <DropdownMenu.Separator />
      {/if}
      <DropdownMenu.Item onSelect={() => void openWith(r.root, r.target.path, 'vscode', item.line)}>
        {t('paths.menu.vscode')}
      </DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => void openWith(r.root, r.target.path, 'cursor', item.line)}>
        {t('paths.menu.cursor')}
      </DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => void openWith(r.root, r.target.path, 'zed', item.line)}>
        {t('paths.menu.zed')}
      </DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => void openWith(r.root, r.target.path, 'explorer')}>
        {t('paths.menu.explorer')}
      </DropdownMenu.Item>
      <DropdownMenu.Separator />
      <DropdownMenu.Item onSelect={() => void copyText(absolute)}>
        {t('paths.menu.copyPath')}
      </DropdownMenu.Item>
      {#if r.target.path}
        <DropdownMenu.Item onSelect={() => void copyText(r.target.path.replaceAll('/', '\\'))}>
          {t('paths.menu.copyRelative')}
        </DropdownMenu.Item>
      {/if}
      <DropdownMenu.Item onSelect={() => void copyText(name)}>{t('paths.menu.copyName')}</DropdownMenu.Item>
    {:else if item}
      <p class="px-2 py-1.5 text-[11.5px] text-faint">{t('paths.menu.outside')}</p>
      {#if canPick}
        <DropdownMenu.Item onSelect={() => void pick()} data-path-pick>
          {t('paths.menu.pick')}
        </DropdownMenu.Item>
      {/if}
      <DropdownMenu.Item onSelect={() => void copyText(item.path)}>
        {t('paths.menu.copyPath')}
      </DropdownMenu.Item>
      <DropdownMenu.Item onSelect={() => void copyText(name)}>{t('paths.menu.copyName')}</DropdownMenu.Item>
    {/if}
  </DropdownMenu.Content>
</DropdownMenu.Root>
