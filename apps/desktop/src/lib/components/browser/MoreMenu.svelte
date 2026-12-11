<script lang="ts">
  // More: find in the page, its size, which changes while the menu
  // stays open (over a live page the menu is a hole in it), the address or the file's path, the system
  // browser through the link dialog, and the developer tools (the page's own, never the app's). On a
  // blank tab every row is off. A new tab is the + menu's, the settings are Settings'.
  import { siteOf } from '$lib/browser/model';
  import type { Page } from '$lib/browser/store.svelte';
  import { IconButton, Menu } from '@monolith/design-system';
  import { Ellipsis } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { capsOf } from '$lib/keys/chord';
  import { isMac } from '$lib/platform';
  import { browser, browserPane, links } from '$lib/stores';
  import { copyText } from '$lib/workspace/external';
  import { filePath } from '../shell/paths';

  let { page }: { page: Page } = $props();
  const t = i18n.t;
  /** The page's inspector: ⌥⌘I on macOS, F12 on Windows (Ctrl+Shift+I opens it too). */
  const INSPECTOR_KEYS = isMac()
    ? capsOf({ ctrl: true, alt: true, shift: false, code: 'KeyI' }).join(' ')
    : 'F12';

  let open = $state(false);
  let local = $derived(page.target !== null || page.info?.local === true);
  /** A page is there to search and to size. */
  let shows = $derived(browser.shows(page));
  let path = $derived(page.target ? filePath({ kind: 'browser', target: page.target }) : null);
  /** What is copied: the file's path, or the address of the page (also of one that is on its way). */
  let copied = $derived(local ? path : page.address || null);
  let system = $derived(!local && siteOf(page.address).host !== '' ? page.address : null);

  /** Opens the Find strip, which takes the focus. */
  function find(): void {
    browser.openFind(page.id);
  }

  async function zoom(step: 'in' | 'out' | 'reset'): Promise<void> {
    await browser.zoom(page.id, step);
    // Without holes the page is a picture under the menu: it is taken again with its new size.
    if (browserPane.covered) setTimeout(() => void browserPane.refresh(), 150);
  }
</script>

<Menu.Root kind="action" bind:open>
  <Menu.Trigger>
    {#snippet child({ props })}
      <!-- Open, it is in the text colour and has no ground. -->
      <IconButton
        {...props}
        label={t('browser.bar.more')}
        icon={Ellipsis}
        size="lg"
        corner="nested"
        tip={false}
        active={open}
        steady
        data-browser-menu
      />
    {/snippet}
  </Menu.Trigger>
  <Menu.Content width={250} align="end" label={t('browser.bar.more')}>
    <div data-browser-more data-measure="browser-more">
      <Menu.Item keys="Ctrl F" disabled={!shows} onselect={find}>{t('browser.more.find')}</Menu.Item>
      <Menu.Stepper
        label={t('browser.more.zoom')}
        value="{page.zoom}%"
        less={t('browser.more.smaller')}
        more={t('browser.more.larger')}
        onless={() => void zoom('out')}
        onmore={() => void zoom('in')}
        reset={page.zoom === 100
          ? undefined
          : { label: t('browser.more.reset'), onselect: () => void zoom('reset') }}
        disabled={!shows}
      />
      <Menu.Divider />
      <Menu.Item disabled={copied === null} onselect={() => copied !== null && void copyText(copied)}>
        {local ? t('browser.more.copyPath') : t('browser.more.copy')}
      </Menu.Item>
      {#if !local}
        <Menu.Item
          disabled={system === null}
          onselect={() => system !== null && links.request(system, { pane: false })}
        >
          {t('browser.more.system')}
        </Menu.Item>
      {/if}
      {#if browser.status?.capabilities.devTools !== false}
        <Menu.Item
          keys={INSPECTOR_KEYS}
          disabled={page.tab === null}
          onselect={() => void browser.devTools(page.id)}
        >
          {t('browser.more.devTools')}
        </Menu.Item>
      {/if}
    </div>
  </Menu.Content>
</Menu.Root>
