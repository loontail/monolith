<script lang="ts">
  // Find in page (docs/design/redesign/browser.md 2.7): a strip under the bar, so it never lies over
  // the page. The engine searches; nothing is put into the page.
  import { untrack } from 'svelte';
  import { MAX_FIND } from '$lib/browser/model';
  import type { Find, Page } from '$lib/browser/store.svelte';
  import { IconButton, Input } from '$lib/components/ui';
  import { ChevronDown, ChevronUp, Search, X } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser } from '$lib/stores';

  let { page, find }: { page: Page; find: Find } = $props();
  const t = i18n.t;

  let input = $state<HTMLInputElement | null>(null);

  // It opens with the focus, which may be in the page; once: a click in the page goes there.
  $effect(() => {
    const field = input;
    if (field) untrack(() => void take(field));
  });

  async function take(field: HTMLInputElement): Promise<void> {
    await browser.takeFocus();
    field.focus();
    field.select();
  }

  function close(): void {
    browser.closeFind(page.id);
    void browser.focusPage(page);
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
  data-measure="browser-find"
>
  <Search size={15} class="shrink-0 text-muted" />
  <!-- Among the strip's buttons its focus is the line under the text (design-system.md 2.10). -->
  <Input
    bind:ref={input}
    value={find.text}
    bare="line"
    placeholder={t('browser.find.placeholder')}
    aria-label={t('browser.find.placeholder')}
    class="flex-1"
    maxlength={MAX_FIND}
    oninput={(e) => browser.find(page.id, e.currentTarget.value)}
    {onkeydown}
    data-browser-find-text
  />
  {#if find.text}
    <!-- Empty while the engine has not said what it found for the text. -->
    <span class="shrink-0 text-row text-muted tabular-nums" role="status" data-browser-find-count>
      {#if find.count !== null}
        {find.count === 0
          ? t('browser.find.none')
          : t('browser.find.count', { active: find.active, count: find.count })}
      {/if}
    </span>
  {/if}
  <div class="flex shrink-0 items-center">
    <IconButton
      label={t('browser.find.previous')}
      keys={['Shift', 'Enter']}
      icon={ChevronUp}
      tip="top"
      disabled={find.count === 0}
      onclick={() => browser.findStep(page.id, -1)}
    />
    <IconButton
      label={t('browser.find.next')}
      keys={['Enter']}
      icon={ChevronDown}
      tip="top"
      disabled={find.count === 0}
      onclick={() => browser.findStep(page.id, 1)}
    />
    <IconButton label={t('browser.find.close')} keys={['Esc']} icon={X} tip="top" onclick={close} />
  </div>
</div>
