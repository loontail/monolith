<script lang="ts">
  // The pane's head: back, forward, reload or stop, the address, the page beside the chat, whose
  // sign-ins (not for a file), and More. 44 px, one line, with its foot line always: the page under
  // it is foreign content that scrolls where the app cannot see it. Its buttons 32 high and 8 round,
  // the first and the last in the island's corners, 6 from its ends as from its top (`Bar`
  // `browser`). Its tooltips open upwards: the page covers what is below.
  import type { Attachment } from 'svelte/attachments';
  import { besideState } from '$lib/browser/split';
  import type { Page } from '$lib/browser/store.svelte';
  import { Bar, IconButton } from '@monolith/design-system';
  import { ArrowLeft, ArrowRight, RotateCw, SplitView, X } from '@monolith/design-system/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser, layout } from '$lib/stores';
  import AddressField from './AddressField.svelte';
  import IdentityMenu from './IdentityMenu.svelte';
  import MoreMenu from './MoreMenu.svelte';

  let { page, visible }: { page: Page; visible: boolean } = $props();
  const t = i18n.t;

  let info = $derived(page.info);
  let local = $derived(page.target !== null || info?.local === true);
  /** Nothing to go to again: a tab that has had no page. */
  let blank = $derived(page.tab === null && !page.last && !page.target);
  let width = $state(0);

  let beside = $derived(
    besideState({
      kind: 'browser',
      split: layout.split,
      chatOpen: layout.chatId !== null,
      width: layout.contentWidth,
    }),
  );
  let besideWhy = $derived(
    beside === 'narrow' ? t('browser.bar.narrow') : beside === 'noChat' ? t('browser.bar.noChat') : undefined,
  );

  const measure: Attachment<HTMLElement> = (el) => {
    const sizes = new ResizeObserver(() => (width = el.clientWidth));
    sizes.observe(el);
    width = el.clientWidth;
    return () => sizes.disconnect();
  };
</script>

<Bar inset="browser" line data-browser-bar data-measure="browser-bar" {@attach measure}>
  <IconButton
    label={t('browser.bar.back')}
    keys={['Alt', 'Left']}
    icon={ArrowLeft}
    tip="top"
    size="lg"
    corner="nested"
    disabled={!info?.canGoBack}
    onclick={() => void browser.history(page.id, 'back')}
  />
  <IconButton
    label={t('browser.bar.forward')}
    keys={['Alt', 'Right']}
    icon={ArrowRight}
    tip="top"
    size="lg"
    corner="nested"
    disabled={!info?.canGoForward}
    onclick={() => void browser.history(page.id, 'forward')}
  />
  {#if info?.loading}
    <IconButton
      label={t('browser.bar.stop')}
      keys={['Esc']}
      icon={X}
      tip="top"
      size="lg"
      corner="nested"
      onclick={() => void browser.history(page.id, 'stop')}
    />
  {:else}
    <IconButton
      label={t('browser.bar.reload')}
      keys={['Ctrl', 'R']}
      icon={RotateCw}
      tip="top"
      size="lg"
      corner="nested"
      disabled={blank}
      onclick={() => void browser.history(page.id, 'reload')}
    />
  {/if}
  <AddressField {page} {visible} />
  <IconButton
    label={layout.split && beside === 'on' ? t('browser.bar.onlyPage') : t('browser.bar.beside')}
    icon={SplitView}
    tip="top"
    size="lg"
    corner="nested"
    active={layout.split && beside === 'on'}
    why={besideWhy}
    onclick={() => layout.setSplit(!layout.split)}
    data-browser-beside={beside}
  />
  {#if !local}<IdentityMenu {page} compact={width > 0 && width < 560} />{/if}
  <MoreMenu {page} />
</Bar>
