<script lang="ts">
  // The pane's bar (W4-08b): back, forward, reload or stop, the address with the site as the
  // engine spells it (punycode) and the connection's state, what was blocked, a local page's
  // web access, the identity, and the menu. 32 px, one line. Its tooltips open upwards: the
  // page covers what is below (airspace).
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ArrowRight from '@lucide/svelte/icons/arrow-right';
  import Ban from '@lucide/svelte/icons/ban';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import FileCode from '@lucide/svelte/icons/file-code';
  import Globe from '@lucide/svelte/icons/globe';
  import Laptop from '@lucide/svelte/icons/laptop';
  import Lock from '@lucide/svelte/icons/lock';
  import RotateCw from '@lucide/svelte/icons/rotate-cw';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import X from '@lucide/svelte/icons/x';
  import { untrack } from 'svelte';
  import {
    addressParts,
    editable,
    hostOf,
    REASON_LABEL,
    REFUSED_LABEL,
    siteOf,
    type Connection,
  } from '$lib/browser/model';
  import type { Page } from '$lib/browser/store.svelte';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import * as Popover from '$lib/components/ui/popover/index.js';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { browser, links, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { copyText } from '$lib/workspace/external';
  import IconButton from '../IconButton.svelte';
  import Shortcut from '../Shortcut.svelte';
  import IdentityChip from './IdentityChip.svelte';
  import LocalWebChip from './LocalWebChip.svelte';

  let { page }: { page: Page } = $props();
  const t = i18n.t;

  let info = $derived(page.info);
  let local = $derived(page.target !== null || info?.local === true);
  let url = $derived(page.address);
  let parts = $derived(addressParts(url));
  /** Of the page that is there: the address it opens at says nothing about a connection. */
  let connection = $derived<Connection>(
    info?.error === 'certificate' ? 'plain' : siteOf(editable(info?.url), local).connection,
  );
  let blocked = $derived(page.blocked.reduce((n, b) => n + b.count, 0));

  let input: HTMLInputElement | undefined = $state();
  let focused = $state(false);
  /** What was entered and waits; a page's own address is never replaced by it. */
  let waits = $derived(page.pending ?? page.search ?? '');
  let shown = $derived(local ? (page.target?.path ?? '') : url || waits);
  /** The page's address, its site apart from the rest; not while something is typed. */
  let siteShown = $derived(!focused && page.draft === null && !local && parts.host !== '');

  // A new tab starts in the address bar, unless something was entered for it already.
  $effect(() => {
    const blank = page.tab === null && !page.target && !page.last;
    if (input && blank && untrack(() => !waits)) input.focus();
  });

  const MARK: Readonly<Record<Connection, { icon: typeof Lock; label: MessageKey } | null>> = {
    secure: { icon: Lock, label: 'browser.bar.secure' },
    plain: { icon: TriangleAlert, label: 'browser.bar.plain' },
    loopback: { icon: Laptop, label: 'browser.bar.loopback' },
    file: { icon: FileCode, label: 'browser.bar.file' },
    none: null,
  };
  let mark = $derived(MARK[connection]);

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    const typed = page.draft ?? shown;
    page.draft = null;
    focused = false;
    input?.blur();
    void browser.go(page.id, typed);
  }

  /** The Find strip has the focus when it opened from the menu. */
  function keepFocus(event: Event): void {
    if (!page.find) return;
    event.preventDefault();
    document.querySelector<HTMLInputElement>('[data-browser-find-text]')?.focus();
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      focused = false;
      input?.blur();
      browser.drop(page.id);
    }
  }
</script>

<div class="flex h-8 shrink-0 items-center gap-0.5 border-b border-line px-1.5 text-caption" data-browser-bar>
  <IconButton
    label={t('browser.bar.back')}
    size="icon-xs"
    side="top"
    disabled={!info?.canGoBack}
    onclick={() => void browser.history(page.id, 'back')}
  >
    <ArrowLeft />
  </IconButton>
  <IconButton
    label={t('browser.bar.forward')}
    size="icon-xs"
    side="top"
    disabled={!info?.canGoForward}
    onclick={() => void browser.history(page.id, 'forward')}
  >
    <ArrowRight />
  </IconButton>
  {#if info?.loading}
    <IconButton
      label={t('browser.bar.stop')}
      size="icon-xs"
      side="top"
      onclick={() => void browser.history(page.id, 'stop')}
    >
      <X />
    </IconButton>
  {:else}
    <IconButton
      label={t('browser.bar.reload')}
      size="icon-xs"
      side="top"
      disabled={page.tab === null && !page.last && !page.target}
      onclick={() => void browser.history(page.id, 'reload')}
    >
      <RotateCw />
    </IconButton>
  {/if}

  <form
    class="relative mx-1 flex h-6 min-w-0 flex-1 items-center gap-1.5 rounded-sm surface-card px-2 ring-1 ring-line-strong focus-within:ring-fg"
    onsubmit={submit}
    data-browser-connection={connection}
  >
    {#if mark}
      {@const Icon = mark.icon}
      <span
        class={cn('flex shrink-0 items-center gap-1 text-faint', connection === 'plain' && 'text-attention')}
        title={info?.error === 'certificate' ? t('browser.bar.certificate') : t(mark.label)}
      >
        <Icon class="size-3" />
        {#if connection === 'plain' && info?.error !== 'certificate'}
          <span class="text-caption">{t('browser.bar.plainMark')}</span>
        {/if}
      </span>
    {:else}
      <Globe class="size-3 shrink-0 text-faint" />
    {/if}
    <span class="relative min-w-0 flex-1">
      <input
        bind:this={input}
        value={page.draft ?? shown}
        oninput={(e) => (page.draft = e.currentTarget.value)}
        class={cn(
          'h-5 w-full min-w-0 bg-transparent text-caption text-fg outline-none placeholder:text-faint',
          siteShown && 'text-transparent',
        )}
        placeholder={t('browser.bar.placeholder')}
        aria-label={t('browser.bar.address')}
        spellcheck="false"
        autocomplete="off"
        onfocus={() => {
          focused = true;
          if (page.draft === null) input?.select();
        }}
        onblur={() => (focused = false)}
        {onkeydown}
        data-browser-address
      />
      {#if siteShown}
        <!-- The site stands out from the rest of the address. -->
        <span
          class="pointer-events-none absolute inset-0 truncate text-caption leading-5 text-faint"
          aria-hidden="true"
          data-browser-shown-address
        >
          {parts.before}<span class="text-fg">{parts.host}</span>{parts.after}
        </span>
      {/if}
    </span>
    <!-- Enter's button, for a screen reader and for anyone who cannot press it. -->
    <button type="submit" class="sr-only" tabindex="-1">{t('browser.bar.go')}</button>
    {#if info?.loading}
      <span
        class="size-2.5 shrink-0 animate-spin rounded-full border border-faint border-t-transparent"
        role="status"
        aria-label={t('browser.loading')}
      ></span>
    {/if}
  </form>

  {#if blocked > 0}
    <Popover.Root>
      <Popover.Trigger
        class="flex h-6 shrink-0 items-center gap-1 rounded-sm px-1.5 text-caption text-muted hover:bg-hover hover:text-fg"
        data-browser-blocked={blocked}
      >
        <Ban class="size-3" />
        {blocked === 1 ? t('browser.blocked.one') : t('browser.blocked.count', { count: blocked })}
      </Popover.Trigger>
      <Popover.Content align="end" class="w-80 p-3">
        <p class="mb-2 text-caption font-medium text-fg">{t('browser.blocked.title')}</p>
        <ul class="flex max-h-64 flex-col gap-1.5 overflow-y-auto text-caption">
          {#each page.blocked as b (`${b.what}|${b.reason}|${b.host}`)}
            <li class="flex flex-col">
              <span class="flex items-baseline gap-1.5 text-nav">
                <span>{t(REFUSED_LABEL[b.what])}</span>
                {#if b.host}<span class="min-w-0 truncate font-mono text-caption text-muted">
                    {b.host}
                  </span>{/if}
                {#if b.count > 1}<span class="text-faint">
                    {t('browser.blocked.times', { count: b.count })}
                  </span>{/if}
              </span>
              {#if b.reason}<span class="text-caption text-faint">{t(REASON_LABEL[b.reason])}</span>{/if}
            </li>
          {/each}
        </ul>
      </Popover.Content>
    </Popover.Root>
  {/if}

  {#if local && browser.status?.capabilities.localWeb}
    <LocalWebChip {page} />
  {/if}
  <IdentityChip {page} />

  <DropdownMenu.Root>
    <DropdownMenu.Trigger>
      {#snippet child({ props })}
        <button
          type="button"
          {...props}
          class="grid size-6 shrink-0 place-items-center rounded-sm text-muted hover:bg-hover hover:text-fg"
          aria-label={t('browser.bar.more')}
          data-browser-menu
        >
          <Ellipsis class="size-3.5" />
        </button>
      {/snippet}
    </DropdownMenu.Trigger>
    <DropdownMenu.Content align="end" class="w-56" onCloseAutoFocus={keepFocus}>
      <DropdownMenu.Item onSelect={() => browser.newTab()}>{t('browser.newTabAction')}</DropdownMenu.Item>
      <DropdownMenu.Separator />
      <DropdownMenu.Item disabled={!browser.shows(page)} onSelect={() => browser.openFind(page.id)}>
        {t('browser.find.title')}<DropdownMenu.Shortcut>
          <Shortcut keys={['Ctrl', 'F']} />
        </DropdownMenu.Shortcut>
      </DropdownMenu.Item>
      {#if !local && hostOf(url)}
        <DropdownMenu.Separator />
        <DropdownMenu.Item onSelect={() => void copyText(url)}>{t('browser.bar.copy')}</DropdownMenu.Item>
        <!-- The system browser always opens through the link dialog (brief 9.2), which takes whole
             addresses: not one that was typed without a scheme and has not opened. -->
        {#if siteOf(url).host}
          <DropdownMenu.Item onSelect={() => links.request(url)}>{t('browser.bar.system')}</DropdownMenu.Item>
        {/if}
      {/if}
      {#if browser.status?.capabilities.devTools}
        <DropdownMenu.Item disabled={page.tab === null} onSelect={() => void browser.devTools(page.id)}>
          {t('browser.bar.devTools')}
        </DropdownMenu.Item>
      {/if}
      <DropdownMenu.Separator />
      <DropdownMenu.Item onSelect={() => ui.openSettings('browser')}>
        {t('browser.bar.settings')}
      </DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>
</div>
