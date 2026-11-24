<script lang="ts">
  // What the slot shows while there is no page (W4-08b): a new tab, the first-use question,
  // starting, and every way a page can be gone. The engine's own error page is off, so these
  // are Monolith's words. No state here offers another account (C5): the actions are reload,
  // open again and try again, on the user's click.
  import ShieldQuestion from '@lucide/svelte/icons/shield-question';
  import { errorKey, LOAD_ERROR, siteOf } from '$lib/browser/model';
  import type { Page } from '$lib/browser/store.svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { browser } from '$lib/stores';

  let { page }: { page: Page } = $props();
  const t = i18n.t;

  let info = $derived(page.info);
  let host = $derived(siteOf(info?.url ?? page.last ?? '').host);

  interface View {
    id: string;
    text: MessageKey;
    detail?: string;
    action?: { label: MessageKey; run: () => void };
  }

  const reload = () => void browser.history(page.id, 'reload');
  const again = () => browser.reopen(page.id);

  let view = $derived.by((): View | null => {
    if (browser.status && !browser.available) return { id: 'unsupported', text: 'browser.error.unsupported' };
    if (page.busy) return { id: 'starting', text: 'browser.state.starting' };
    if (page.error) {
      const guard = page.error.code === 'browserGuard';
      return {
        id: page.error.code ?? 'failed',
        text: errorKey(page.error.code),
        // The start guard's reasons, every one (nothing is worked around).
        detail: guard ? page.error.message : undefined,
        action: page.target || page.last ? { label: 'browser.state.tryAgain', run: again } : undefined,
      };
    }
    if (page.ended)
      return {
        id: 'ended',
        text: page.ended === 'browserEnded' ? 'browser.state.ended' : 'browser.state.closed',
        action: page.target || page.last ? { label: 'browser.state.again', run: again } : undefined,
      };
    if (info?.crashed)
      return {
        id: 'crashed',
        text: 'browser.state.crashed',
        action: { label: 'browser.state.reload', run: reload },
      };
    if (info?.error)
      return {
        id: `load-${info.error}`,
        text: LOAD_ERROR[info.error],
        detail: host,
        action: { label: 'browser.state.reload', run: reload },
      };
    return null;
  });
</script>

<div class="grid h-full place-items-center overflow-y-auto p-8" data-browser-state={view?.id ?? 'start'}>
  {#if view}
    <div class="flex max-w-md flex-col items-center gap-2.5 text-center">
      {#if view.id === 'starting'}
        <span
          class="size-4 animate-spin rounded-full border-2 border-faint border-t-transparent"
          aria-hidden="true"
        ></span>
      {/if}
      <p class="text-[13px] leading-5 text-muted-foreground" role="status">{t(view.text)}</p>
      {#if view.detail}
        <p
          class="max-h-32 overflow-y-auto font-mono text-[11.5px] leading-5 break-words text-faint select-text"
        >
          {view.detail}
        </p>
      {/if}
      {#if view.action}
        <Button size="sm" variant="outline" onclick={view.action.run} data-browser-again>
          {t(view.action.label)}
        </Button>
      {/if}
    </div>
  {:else if page.waiting !== null}
    <div
      class="flex max-w-[460px] flex-col gap-3 rounded-xl border border-border-strong bg-popover p-4"
      role="group"
      aria-labelledby="browser-smart-title"
      data-browser-first-use
    >
      <p id="browser-smart-title" class="flex items-center gap-2 text-[13px] font-medium text-foreground">
        <ShieldQuestion class="size-4 text-muted-foreground" />{t('browser.smart.title')}
      </p>
      <p class="text-[12.5px] leading-5 text-muted-foreground">{t('browser.smart.body')}</p>
      <div class="flex justify-end gap-2">
        <Button
          size="sm"
          variant="outline"
          onclick={() => void browser.answerSmartScreen(true)}
          data-smart="on"
        >
          {t('browser.smart.on')}
        </Button>
        <Button size="sm" onclick={() => void browser.answerSmartScreen(false)} data-smart="off">
          {t('browser.smart.off')}
        </Button>
      </div>
    </div>
  {:else}
    <div class="flex max-w-md flex-col items-center gap-1.5 text-center">
      <p class="text-[13px] font-medium text-foreground">{t('browser.start.title')}</p>
      <p class="text-[12.5px] leading-5 text-muted-foreground">{t('browser.start.body')}</p>
      {#if browser.settings && !browser.settings.search}
        <p class="text-[12px] text-faint">{t('browser.start.noSearch')}</p>
      {/if}
      {#if browser.status?.managed.blockExternal}
        <p class="text-[12px] text-state-attention">{t('browser.state.managed')}</p>
      {/if}
    </div>
  {/if}
</div>
