<script lang="ts">
  // What the slot shows without a page (docs/design/redesign/browser.md 2.8): the browser starting, and
  // every way a page can be gone or kept out. The engine's own error page is off, so these are
  // Monolith's words. No state offers another profile or account (C5): the actions are reload, open
  // again, try again and the system browser, each the user's click. A blank tab shows nothing.
  import { errorKey, hostOf, LOAD_ERROR } from '$lib/browser/model';
  import type { Page } from '$lib/browser/store.svelte';
  import { ErrorState, LoadingState } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import { browser, links } from '$lib/stores';
  import { identityName } from './identity';

  let { page }: { page: Page } = $props();
  const t = i18n.t;

  interface Action {
    label: string;
    onclick: () => void;
  }
  type View =
    | { id: string; kind: 'starting' }
    | { id: string; kind: 'error'; title: string; text?: string; reasons?: string[]; action?: Action };

  let info = $derived(page.info);
  /** Where the page is, as its state names it: the site, else a file's name, else the address. */
  let host = $derived(hostOf(page.address) || (page.target?.path.split('/').at(-1) ?? '') || page.address);

  const reload = (): Action => ({
    label: t('browser.page.reload'),
    onclick: () => void browser.history(page.id, 'reload'),
  });
  const again = (label: string): Action => ({ label, onclick: () => browser.reopen(page.id) });
  /** It opens again as it was, a file or an address: not as a profile that is gone, which never opens. */
  let reopens = $derived(
    (page.target !== null || page.last !== null) &&
      page.error?.code !== 'profileGone' &&
      !browser.profileGone(page.identity),
  );

  let view = $derived.by((): View | null => {
    if (browser.status && !browser.available)
      return { id: 'unsupported', kind: 'error', title: t('browser.error.unsupported') };
    if (page.busy || page.pending !== null) return { id: 'starting', kind: 'starting' };
    const error = page.error;
    if (error) {
      const code = error.code ?? 'failed';
      if (code === 'browserGuard') {
        const reasons = browser.status?.refusals.length
          ? browser.status.refusals
          : error.message.split(/;\s*/u).filter(Boolean);
        const action = reopens ? again(t('browser.page.tryAgain')) : undefined;
        return { id: code, kind: 'error', title: t('browser.page.guard'), reasons, action };
      }
      if (code === 'blockedVendor') {
        const to = page.last;
        return {
          id: code,
          kind: 'error',
          title: t('browser.page.vendor', { host }),
          text: t('browser.page.vendorBody'),
          action: to
            ? { label: t('browser.page.system'), onclick: () => links.request(to, { pane: false }) }
            : undefined,
        };
      }
      // An address that is refused is refused again, and a file that is gone stays gone.
      if (code.startsWith('blocked') || code === 'fileGone' || code === 'browserUnsupported')
        return { id: code, kind: 'error', title: t(errorKey(code)) };
      if (code === 'tabLimit')
        return {
          id: code,
          kind: 'error',
          title: t(errorKey(code)),
          text: t('browser.page.tabLimitBody'),
          action: again(t('browser.page.tryAgain')),
        };
      return {
        id: code,
        kind: 'error',
        title: t(errorKey(code)),
        action: reopens ? again(t('browser.page.tryAgain')) : undefined,
      };
    }
    if (page.ended)
      return {
        id: 'ended',
        kind: 'error',
        title:
          page.ended === 'browserEnded'
            ? t('browser.page.ended', { name: identityName(page.identity) })
            : t('browser.page.closed'),
        action: reopens ? again(t('browser.page.again')) : undefined,
      };
    if (info?.crashed)
      return { id: 'crashed', kind: 'error', title: t('browser.page.crashed'), action: reload() };
    if (info?.error)
      return {
        id: `load-${info.error}`,
        kind: 'error',
        title: t(LOAD_ERROR[info.error], { host }),
        action: reload(),
      };
    if (page.tab === null && browser.statusFailed)
      return {
        id: 'unread',
        kind: 'error',
        title: t('browser.page.unread'),
        action: { label: t('browser.page.tryAgain'), onclick: () => void browser.refresh() },
      };
    return null;
  });

  /** The spinner shows when starting takes a while (300 ms), never as a flash. */
  let late = $state(false);
  let starting = $derived(view?.kind === 'starting');
  $effect(() => {
    if (!starting) return;
    const timer = setTimeout(() => (late = true), 300);
    return () => {
      clearTimeout(timer);
      late = false;
    };
  });
</script>

{#if view}
  <!-- Its middle is above the slot's: 60 px of the state's own and 60 here. -->
  <div class="flex h-full flex-col pb-[60px]" data-browser-state={view.id}>
    {#if view.kind === 'starting'}
      {#if late}<LoadingState scale="page" text={t('browser.page.starting')} />{/if}
    {:else}
      <ErrorState
        scale="page"
        title={view.title}
        text={view.reasons ? reasons : view.text}
        actions={view.action ? [{ ...view.action }] : []}
      />
    {/if}
  </div>
{/if}

{#snippet reasons()}
  {#if view?.kind === 'error' && view.reasons}
    <span class="grid gap-1 font-mono text-label select-text" data-browser-reasons>
      {#each view.reasons as reason (reason)}<span>{reason}</span>{/each}
    </span>
  {/if}
{/snippet}
