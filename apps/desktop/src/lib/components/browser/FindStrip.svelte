<script lang="ts">
  // Find in page (docs/design/redesign/browser.md 2.7): a strip under the bar, so it never lies over
  // the page. The engine searches; nothing is put into the page.
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronUp from '@lucide/svelte/icons/chevron-up';
  import Search from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import { browserPort } from '$lib/browser/port';
  import type { Find, Page } from '$lib/browser/store.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser } from '$lib/stores';
  import IconButton from '../IconButton.svelte';

  let { page, find }: { page: Page; find: Find } = $props();
  const t = i18n.t;

  let input: HTMLInputElement | undefined = $state();

  // It opens with the focus, which may be in the page.
  $effect(() => {
    if (input) void take(input);
  });

  async function take(field: HTMLInputElement): Promise<void> {
    if (browser.focusedTab !== null) await browserPort().focus(null);
    field.focus();
    field.select();
  }

  function close(): void {
    browser.closeFind(page.id);
    if (page.tab !== null) void browserPort().focus(page.tab);
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') close();
    else if (event.key === 'Enter') browser.findStep(page.id, event.shiftKey ? -1 : 1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<div
  class="flex h-[46px] shrink-0 items-center gap-3 border-b border-line surface-card pr-3 pl-[18px]"
  role="search"
  data-browser-find
>
  <Search class="size-[15px] shrink-0 text-faint" />
  <input
    bind:this={input}
    value={find.text}
    oninput={(e) => browser.find(page.id, e.currentTarget.value)}
    class="h-8 min-w-0 flex-1 bg-transparent text-base text-fg outline-none placeholder:text-faint"
    placeholder={t('browser.find.title')}
    aria-label={t('browser.find.title')}
    spellcheck="false"
    autocomplete="off"
    {onkeydown}
    data-browser-find-text
  />
  {#if find.text}
    <span class="shrink-0 text-label text-muted tabular-nums" role="status" data-browser-find-count>
      {find.count === 0
        ? t('browser.find.none')
        : t('browser.find.count', { active: find.active, count: find.count })}
    </span>
  {/if}
  <div class="flex shrink-0 items-center">
    <IconButton
      label={t('browser.find.previous')}
      keys={['Shift', 'Enter']}
      side="top"
      disabled={find.count === 0}
      onclick={() => browser.findStep(page.id, -1)}
    >
      <ChevronUp />
    </IconButton>
    <IconButton
      label={t('browser.find.next')}
      keys={['Enter']}
      side="top"
      disabled={find.count === 0}
      onclick={() => browser.findStep(page.id, 1)}
    >
      <ChevronDown />
    </IconButton>
    <IconButton label={t('browser.find.close')} keys={['Esc']} side="top" onclick={close}>
      <X />
    </IconButton>
  </div>
</div>
